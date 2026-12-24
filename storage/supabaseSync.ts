// storage/supabaseSync.ts
// Client Auth + Synchronisation bidirectionnelle des cartes Remember avec Supabase (V3.2).
// Tourne dans l'Offscreen Document (seul propriétaire de PGlite) pour éviter toute course sur le refresh_token.

import {
  applyRemoteCards,
  countDirtyCards,
  getDirtyCards,
  markAllCardsDirty,
  markCardsSynced,
  type RemoteCardSyncRow,
} from './cardsRepository';
import {
  DEFAULT_REMINDER_SETTINGS,
  type ReminderSettings,
} from '../core/remember/scheduler';
import type { ExtensionResponse } from '../messaging/messageTypes';

const AUTH_STORAGE_KEY = 'sb_cloud_auth_session';
const META_STORAGE_KEY = 'sb_cloud_sync_meta';

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';
const SUPABASE_KEY =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ??
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ??
  '';

export interface CloudAuthSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch secondes
  userId: string;
  email: string;
}

interface CloudSyncMeta {
  lastSyncedAt: string | null;
  lastSyncAttemptAt: number | null;
  lastError: string | null;
}

export interface SyncStatus {
  configured: boolean;
  connected: boolean;
  email: string | null;
  lastSyncedAt: string | null;
  lastSyncAttemptAt: number | null;
  pendingCount: number;
  lastError: string | null;
}

interface GoTrueTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
  user?: {
    id: string;
    email?: string;
  };
  error?: string;
  error_description?: string;
  msg?: string;
  message?: string;
}

let refreshPromise: Promise<CloudAuthSession | null> | null = null;
let activeSyncPromise: Promise<SyncStatus> | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_KEY);
}

export async function isCloudConnected(): Promise<boolean> {
  const session = await loadStoredSession();
  return Boolean(session && isSupabaseConfigured());
}

export async function getSyncStatus(): Promise<SyncStatus> {
  const [session, meta, pendingCount] = await Promise.all([
    loadStoredSession(),
    loadSyncMeta(),
    countDirtyCards().catch(() => 0),
  ]);

  return {
    configured: isSupabaseConfigured(),
    connected: Boolean(session),
    email: session?.email ?? null,
    lastSyncedAt: meta.lastSyncedAt,
    lastSyncAttemptAt: meta.lastSyncAttemptAt,
    pendingCount,
    lastError: meta.lastError,
  };
}

// ── Authentification (Email + mot de passe) ────────────────────────────────

export async function signUpCloud(
  email: string,
  password: string,
): Promise<{ status: SyncStatus; notice?: string }> {
  ensureConfigured();
  const cleanEmail = email.trim();
  if (!cleanEmail || password.length < 6) {
    throw new Error('Saisis un email valide et un mot de passe d’au moins 6 caractères.');
  }

  const res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
    method: 'POST',
    headers: baseHeaders(),
    body: JSON.stringify({ email: cleanEmail, password }),
  });

  const data = (await res.json().catch(() => ({}))) as GoTrueTokenResponse;
  if (!res.ok) {
    throw new Error(extractErrorMessage(data, 'Impossible de créer le compte.'));
  }

  // Si la confirmation d'email est désactivée, Supabase renvoie directement une session active
  if (data.access_token && data.refresh_token && data.user?.id) {
    await saveSessionFromResponse(data, cleanEmail);
    await saveSyncMeta({ lastSyncedAt: null, lastSyncAttemptAt: null, lastError: null });
    await markAllCardsDirty();
    const status = await syncCardsNow();
    return { status, notice: 'Compte créé et synchronisé !' };
  }

  const status = await getSyncStatus();
  return {
    status,
    notice: 'Compte créé ! Vérifie ta boîte mail pour confirmer ton adresse, puis connecte-toi.',
  };
}

export async function signInCloud(
  email: string,
  password: string,
): Promise<{ status: SyncStatus; notice?: string }> {
  ensureConfigured();
  const cleanEmail = email.trim();
  if (!cleanEmail || !password) {
    throw new Error('Email et mot de passe requis.');
  }

  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: baseHeaders(),
    body: JSON.stringify({ email: cleanEmail, password }),
  });

  const data = (await res.json().catch(() => ({}))) as GoTrueTokenResponse;
  if (!res.ok || !data.access_token || !data.refresh_token || !data.user?.id) {
    throw new Error(extractErrorMessage(data, 'Identifiants incorrects.'));
  }

  await saveSessionFromResponse(data, cleanEmail);
  // Réinitialise le curseur pour récupérer toutes les cartes cloud existantes du compte
  // et marque les cartes locales pour les fusionner vers le cloud
  await saveSyncMeta({ lastSyncedAt: null, lastSyncAttemptAt: null, lastError: null });
  await markAllCardsDirty();

  const status = await syncCardsNow();
  return { status, notice: 'Connecté et synchronisé !' };
}

export async function signOutCloud(): Promise<SyncStatus> {
  const session = await loadStoredSession();
  if (session && isSupabaseConfigured()) {
    fetch(`${SUPABASE_URL}/auth/v1/logout`, {
      method: 'POST',
      headers: authHeaders(session.accessToken),
    }).catch(() => {});
  }

  await removeKv(AUTH_STORAGE_KEY);
  await removeKv(META_STORAGE_KEY);
  return getSyncStatus();
}

// ── Synchronisation bidirectionnelle (Push dirty + Pull incrémental) ───────

export function syncCardsNow(): Promise<SyncStatus> {
  if (!activeSyncPromise) {
    activeSyncPromise = runSyncInternal().finally(() => {
      activeSyncPromise = null;
    });
  }
  return activeSyncPromise;
}

async function runSyncInternal(): Promise<SyncStatus> {
  if (!isSupabaseConfigured()) {
    return getSyncStatus();
  }

  const session = await getValidSession();
  if (!session) {
    return getSyncStatus();
  }

  const meta = await loadSyncMeta();
  const attemptAt = Date.now();
  let newestCursor = meta.lastSyncedAt;

  try {
    // 1. PUSH : envoie toutes les cartes locales modifiées / créées / supprimées
    const dirtyCards = await getDirtyCards();
    if (dirtyCards.length > 0) {
      const payload = dirtyCards.map((c) => ({
        sync_id: c.syncId,
        user_id: session.userId,
        content: c.content,
        note: c.note,
        source: c.source,
        page_title: c.pageTitle,
        page_url: c.pageUrl,
        created_at: c.createdAtIso,
        due_at: c.dueAtIso,
        interval: c.interval,
        ease: c.ease,
        reps: c.reps,
        deleted: c.deleted,
      }));

      const pushRes = await fetch(`${SUPABASE_URL}/rest/v1/cards?on_conflict=sync_id`, {
        method: 'POST',
        headers: {
          ...authHeaders(session.accessToken),
          Prefer: 'resolution=merge-duplicates,return=representation',
        },
        body: JSON.stringify(payload),
      });

      if (!pushRes.ok) {
        const errBody = await pushRes.json().catch(() => ({}));
        throw new Error(extractErrorMessage(errBody, `Échec push (${pushRes.status})`));
      }

      const pushedRows = (await pushRes.json()) as Array<{
        sync_id: string;
        updated_at: string;
        deleted: boolean;
      }>;
      await markCardsSynced(pushedRows);
      for (const r of pushedRows) {
        if (!newestCursor || r.updated_at > newestCursor) {
          newestCursor = r.updated_at;
        }
      }
    }

    // 2. PULL : récupère toutes les cartes distantes modifiées depuis le dernier curseur
    const queryParts = ['select=*', 'order=updated_at.asc'];
    if (meta.lastSyncedAt) {
      queryParts.push(`updated_at=gt.${encodeURIComponent(meta.lastSyncedAt)}`);
    } else {
      // Première sync : inutile de télécharger d'anciens tombstones distants
      queryParts.push('deleted=eq.false');
    }

    const pullRes = await fetch(`${SUPABASE_URL}/rest/v1/cards?${queryParts.join('&')}`, {
      method: 'GET',
      headers: authHeaders(session.accessToken),
    });

    if (!pullRes.ok) {
      const errBody = await pullRes.json().catch(() => ({}));
      throw new Error(extractErrorMessage(errBody, `Échec pull (${pullRes.status})`));
    }

    const remoteCards = (await pullRes.json()) as RemoteCardSyncRow[];
    if (remoteCards.length > 0) {
      await applyRemoteCards(remoteCards);
      const lastRemote = remoteCards[remoteCards.length - 1].updated_at;
      if (!newestCursor || lastRemote > newestCursor) {
        newestCursor = lastRemote;
      }
    }

    // 3. SYNC RÉGLAGES RAPPELS : pousse les plages horaires et le fuseau local vers Supabase
    await pushReminderSettings(session).catch((err) =>
      console.warn('[Second Brain] Sync préférences rappels ignorée :', err),
    );

    await saveSyncMeta({
      lastSyncedAt: newestCursor,
      lastSyncAttemptAt: attemptAt,
      lastError: null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur de synchronisation';
    console.warn('[Second Brain] Erreur sync Supabase :', message);
    await saveSyncMeta({
      lastSyncedAt: meta.lastSyncedAt,
      lastSyncAttemptAt: attemptAt,
      lastError: message,
    });
  }

  return getSyncStatus();
}

async function pushReminderSettings(session: CloudAuthSession): Promise<void> {
  const reminders = await fetchReminderSettingsFromBackground();
  const timezone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris';

  await fetch(`${SUPABASE_URL}/rest/v1/reminder_settings?on_conflict=user_id`, {
    method: 'POST',
    headers: {
      ...authHeaders(session.accessToken),
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({
      user_id: session.userId,
      enabled: reminders.enabled,
      timezone,
      max_per_day: reminders.maxPerDay,
      min_gap_minutes: reminders.minGapMinutes,
      windows: reminders.windows,
    }),
  });
}

async function fetchReminderSettingsFromBackground(): Promise<ReminderSettings> {
  try {
    const res = (await browser.runtime.sendMessage({
      type: 'GET_REMINDER_SETTINGS_INTERNAL',
    })) as ExtensionResponse | undefined;
    if (res?.type === 'REMINDER_SETTINGS_DATA') {
      return res.reminders;
    }
  } catch {
    // fallback ci-dessous
  }
  return DEFAULT_REMINDER_SETTINGS;
}

// ── Gestion de session & refresh token single-flight ───────────────────────

async function getValidSession(): Promise<CloudAuthSession | null> {
  const session = await loadStoredSession();
  if (!session) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (session.expiresAt - nowSec > 60) {
    return session;
  }

  if (!refreshPromise) {
    refreshPromise = refreshSession(session).finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

async function refreshSession(current: CloudAuthSession): Promise<CloudAuthSession | null> {
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: baseHeaders(),
      body: JSON.stringify({ refresh_token: current.refreshToken }),
    });

    const data = (await res.json().catch(() => ({}))) as GoTrueTokenResponse;
    if (!res.ok || !data.access_token || !data.refresh_token) {
      if (res.status === 400 || res.status === 401) {
        await removeKv(AUTH_STORAGE_KEY);
        const meta = await loadSyncMeta();
        await saveSyncMeta({
          ...meta,
          lastError: 'Session expirée, reconnecte-toi dans les Paramètres.',
        });
        return null;
      }
      return null;
    }

    return saveSessionFromResponse(data, current.email, current.userId);
  } catch {
    return null;
  }
}

async function saveSessionFromResponse(
  data: GoTrueTokenResponse,
  fallbackEmail: string,
  fallbackUserId?: string,
): Promise<CloudAuthSession> {
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = data.expires_at ?? nowSec + (data.expires_in ?? 3600);
  const session: CloudAuthSession = {
    accessToken: data.access_token!,
    refreshToken: data.refresh_token!,
    expiresAt,
    userId: data.user?.id ?? fallbackUserId ?? '',
    email: data.user?.email ?? fallbackEmail,
  };
  await setKv(AUTH_STORAGE_KEY, session);
  return session;
}

async function loadStoredSession(): Promise<CloudAuthSession | null> {
  try {
    const stored = await getKv<CloudAuthSession>(AUTH_STORAGE_KEY);
    if (!stored?.accessToken || !stored?.refreshToken || !stored?.userId) return null;
    return stored;
  } catch {
    return null;
  }
}

async function loadSyncMeta(): Promise<CloudSyncMeta> {
  try {
    const stored = await getKv<Partial<CloudSyncMeta>>(META_STORAGE_KEY);
    return {
      lastSyncedAt: stored?.lastSyncedAt ?? null,
      lastSyncAttemptAt: stored?.lastSyncAttemptAt ?? null,
      lastError: stored?.lastError ?? null,
    };
  } catch {
    return { lastSyncedAt: null, lastSyncAttemptAt: null, lastError: null };
  }
}

async function saveSyncMeta(meta: CloudSyncMeta): Promise<void> {
  await setKv(META_STORAGE_KEY, meta);
}

/**
 * Stockage clé-valeur compatible Offscreen Document MV3 :
 * Dans un Offscreen Document Chrome, `chrome.storage` n'est pas exposé (seul `chrome.runtime` l'est),
 * tandis que `localStorage` persiste sur l'origine `chrome-extension://<id>`.
 */
async function getKv<T>(key: string): Promise<T | null> {
  if (typeof browser !== 'undefined' && browser.storage?.local) {
    const res = await browser.storage.local.get(key);
    return (res[key] as T | undefined) ?? null;
  }
  if (typeof localStorage !== 'undefined') {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  }
  return null;
}

async function setKv(key: string, value: unknown): Promise<void> {
  if (typeof browser !== 'undefined' && browser.storage?.local) {
    await browser.storage.local.set({ [key]: value });
    return;
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(key, JSON.stringify(value));
  }
}

async function removeKv(key: string): Promise<void> {
  if (typeof browser !== 'undefined' && browser.storage?.local) {
    await browser.storage.local.remove(key);
    return;
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(key);
  }
}

function ensureConfigured(): void {
  if (!isSupabaseConfigured()) {
    throw new Error(
      'Variables VITE_SUPABASE_URL et VITE_SUPABASE_PUBLISHABLE_KEY manquantes dans .env.',
    );
  }
}

function baseHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    apikey: SUPABASE_KEY,
  };
}

function authHeaders(accessToken: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${accessToken}`,
  };
}

function extractErrorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    const msg =
      obj.msg ?? obj.error_description ?? obj.message ?? obj.details ?? obj.error;
    if (typeof msg === 'string' && msg.trim()) {
      if (/invalid login credentials/i.test(msg)) {
        return 'Email ou mot de passe incorrect.';
      }
      if (/email not confirmed/i.test(msg)) {
        return 'Adresse email non confirmée (vérifie ta boîte mail).';
      }
      if (/user already registered/i.test(msg)) {
        return 'Un compte existe déjà avec cet email (utilise « Se connecter »).';
      }
      return msg;
    }
  }
  return fallback;
}
