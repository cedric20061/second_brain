// mobile/src/lib/api.ts
// Client Auth + PostgREST + Edge Functions Supabase pour la PWA Mobile.

import type { CardSource, MobileCard } from './sm2';

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';
const SUPABASE_KEY =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ??
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ??
  '';

const SESSION_KEY = 'sb_mobile_auth_session';

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch sec
  userId: string;
  email: string;
}

export interface ReminderWindow {
  startHour: number;
  endHour: number;
}

export interface CloudReminderSettings {
  enabled: boolean;
  timezone: string;
  maxPerDay: number;
  minGapMinutes: number;
  windows: ReminderWindow[];
}

export const DEFAULT_CLOUD_REMINDERS: CloudReminderSettings = {
  enabled: true,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris',
  maxPerDay: 3,
  minGapMinutes: 45,
  windows: [
    { startHour: 9, endHour: 12 },
    { startHour: 14, endHour: 19 },
  ],
};

interface GoTrueResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
  user?: { id: string; email?: string };
  msg?: string;
  error_description?: string;
  message?: string;
  error?: string;
}

interface RemoteCardRow {
  sync_id: string;
  content: string;
  note: string | null;
  source: CardSource;
  page_title: string | null;
  page_url: string | null;
  created_at: string;
  due_at: string;
  updated_at: string;
  interval: number;
  ease: number;
  reps: number;
  deleted: boolean;
}

let refreshInFlight: Promise<AuthSession | null> | null = null;

export function isConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_KEY);
}

export function loadSavedSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    return parsed?.accessToken && parsed?.refreshToken && parsed?.userId ? parsed : null;
  } catch {
    return null;
  }
}

function saveSession(session: AuthSession): void {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSavedSession(): void {
  localStorage.removeItem(SESSION_KEY);
}

/**
 * Intercepte un retour de confirmation email / magic link Supabase dans l'URL
 * (ex. `#access_token=...&refresh_token=...&type=signup`), connecte automatiquement
 * l'utilisateur et nettoie la barre d'adresse.
 */
export async function consumeAuthHashFromUrl(): Promise<{
  session: AuthSession;
  message: string;
} | null> {
  if (!window.location.hash || !window.location.hash.includes('access_token=')) {
    return null;
  }

  const hashParams = new URLSearchParams(window.location.hash.slice(1));
  const accessToken = hashParams.get('access_token');
  const refreshToken = hashParams.get('refresh_token');
  const expiresIn = Number(hashParams.get('expires_in') ?? '3600');
  const type = hashParams.get('type');

  // Nettoie immédiatement le hash de l'URL
  window.history.replaceState(null, '', window.location.pathname + window.location.search);

  if (!accessToken || !refreshToken || !isConfigured()) return null;

  const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: authHeaders(accessToken),
  });
  if (!userRes.ok) return null;

  const user = (await userRes.json()) as { id: string; email?: string };
  const session: AuthSession = {
    accessToken,
    refreshToken,
    expiresAt: Math.floor(Date.now() / 1000) + expiresIn,
    userId: user.id,
    email: user.email ?? '',
  };
  saveSession(session);

  return {
    session,
    message:
      type === 'signup'
        ? '✓ Adresse email confirmée ! Ton compte est connecté.'
        : '✓ Session restaurée.',
  };
}

export async function signInWithPassword(email: string, password: string): Promise<AuthSession> {
  assertConfigured();
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: baseHeaders(),
    body: JSON.stringify({ email: email.trim(), password }),
  });
  const data = (await res.json().catch(() => ({}))) as GoTrueResponse;
  if (!res.ok || !data.access_token || !data.refresh_token || !data.user?.id) {
    throw new Error(parseApiError(data, 'Identifiants incorrects.'));
  }

  const session: AuthSession = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: data.expires_at ?? Math.floor(Date.now() / 1000) + (data.expires_in ?? 3600),
    userId: data.user.id,
    email: data.user.email ?? email.trim(),
  };
  saveSession(session);
  return session;
}

export async function signUpWithPassword(
  email: string,
  password: string,
): Promise<{ session: AuthSession | null; notice: string }> {
  assertConfigured();
  const cleanEmail = email.trim();
  const res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
    method: 'POST',
    headers: baseHeaders(),
    body: JSON.stringify({
      email: cleanEmail,
      password,
      options: { emailRedirectTo: `${window.location.origin}/app` },
    }),
  });
  const data = (await res.json().catch(() => ({}))) as GoTrueResponse;
  if (!res.ok) {
    throw new Error(parseApiError(data, 'Impossible de créer le compte.'));
  }

  if (data.access_token && data.refresh_token && data.user?.id) {
    const session: AuthSession = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: data.expires_at ?? Math.floor(Date.now() / 1000) + (data.expires_in ?? 3600),
      userId: data.user.id,
      email: data.user.email ?? cleanEmail,
    };
    saveSession(session);
    return { session, notice: 'Compte créé et connecté !' };
  }

  return {
    session: null,
    notice: 'Compte créé ! Clique sur le lien reçu par email pour confirmer ton adresse.',
  };
}

export async function signOut(): Promise<void> {
  const current = loadSavedSession();
  if (current && isConfigured()) {
    fetch(`${SUPABASE_URL}/auth/v1/logout`, {
      method: 'POST',
      headers: authHeaders(current.accessToken),
    }).catch(() => {});
  }
  clearSavedSession();
}

export async function getValidSession(): Promise<AuthSession | null> {
  const current = loadSavedSession();
  if (!current) return null;

  if (current.expiresAt - Math.floor(Date.now() / 1000) > 60) {
    return current;
  }

  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
          method: 'POST',
          headers: baseHeaders(),
          body: JSON.stringify({ refresh_token: current.refreshToken }),
        });
        const data = (await res.json().catch(() => ({}))) as GoTrueResponse;
        if (!res.ok || !data.access_token || !data.refresh_token) {
          if (res.status === 400 || res.status === 401) clearSavedSession();
          return null;
        }
        const refreshed: AuthSession = {
          accessToken: data.access_token,
          refreshToken: data.refresh_token,
          expiresAt: data.expires_at ?? Math.floor(Date.now() / 1000) + (data.expires_in ?? 3600),
          userId: data.user?.id ?? current.userId,
          email: data.user?.email ?? current.email,
        };
        saveSession(refreshed);
        return refreshed;
      } catch {
        return null;
      }
    })().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

// ── Cartes Remember (Push / Pull) ──────────────────────────────────────────

export async function pushCardsToCloud(
  session: AuthSession,
  dirtyCards: MobileCard[],
): Promise<Array<{ sync_id: string; updated_at: string; deleted: boolean }>> {
  if (dirtyCards.length === 0) return [];

  const payload = dirtyCards.map((c) => ({
    sync_id: c.syncId,
    user_id: session.userId,
    content: c.content,
    note: c.note,
    source: c.source,
    page_title: c.pageTitle,
    page_url: c.pageUrl,
    created_at: c.createdAt,
    due_at: c.dueAt,
    interval: c.interval,
    ease: c.ease,
    reps: c.reps,
    deleted: Boolean(c.deleted),
  }));

  const res = await fetch(`${SUPABASE_URL}/rest/v1/cards?on_conflict=sync_id`, {
    method: 'POST',
    headers: {
      ...authHeaders(session.accessToken),
      Prefer: 'resolution=merge-duplicates,return=representation',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(parseApiError(err, `Échec envoi cartes (${res.status})`));
  }

  return (await res.json()) as Array<{ sync_id: string; updated_at: string; deleted: boolean }>;
}

export async function pullCardsFromCloud(
  session: AuthSession,
  sinceIso: string | null,
): Promise<MobileCard[]> {
  const params = ['select=*', 'order=updated_at.asc'];
  if (sinceIso) {
    params.push(`updated_at=gt.${encodeURIComponent(sinceIso)}`);
  } else {
    params.push('deleted=eq.false');
  }

  const res = await fetch(`${SUPABASE_URL}/rest/v1/cards?${params.join('&')}`, {
    headers: authHeaders(session.accessToken),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(parseApiError(err, `Échec récupération cartes (${res.status})`));
  }

  const rows = (await res.json()) as RemoteCardRow[];
  return rows.map((r) => ({
    syncId: r.sync_id,
    content: r.content,
    note: r.note,
    source: r.source,
    pageTitle: r.page_title,
    pageUrl: r.page_url,
    createdAt: r.created_at,
    dueAt: r.due_at,
    updatedAt: r.updated_at,
    interval: Number(r.interval),
    ease: Number(r.ease),
    reps: Number(r.reps),
    deleted: Boolean(r.deleted),
    dirty: false,
  }));
}

// ── Préférences de rappels & Web Push ──────────────────────────────────────

export async function fetchCloudReminderSettings(): Promise<CloudReminderSettings> {
  const session = await getValidSession();
  if (!session) return DEFAULT_CLOUD_REMINDERS;

  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/reminder_settings?user_id=eq.${session.userId}&select=*`,
    { headers: authHeaders(session.accessToken) },
  );
  if (!res.ok) return DEFAULT_CLOUD_REMINDERS;

  const rows = (await res.json()) as Array<{
    enabled: boolean;
    timezone: string;
    max_per_day: number;
    min_gap_minutes: number;
    windows: ReminderWindow[];
  }>;
  if (!rows[0]) return DEFAULT_CLOUD_REMINDERS;

  return {
    enabled: rows[0].enabled,
    timezone: rows[0].timezone || DEFAULT_CLOUD_REMINDERS.timezone,
    maxPerDay: Number(rows[0].max_per_day ?? 3),
    minGapMinutes: Number(rows[0].min_gap_minutes ?? 45),
    windows: Array.isArray(rows[0].windows) ? rows[0].windows : DEFAULT_CLOUD_REMINDERS.windows,
  };
}

export async function saveCloudReminderSettings(next: CloudReminderSettings): Promise<void> {
  const session = await getValidSession();
  if (!session) throw new Error('Session expirée.');

  const res = await fetch(`${SUPABASE_URL}/rest/v1/reminder_settings?on_conflict=user_id`, {
    method: 'POST',
    headers: {
      ...authHeaders(session.accessToken),
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({
      user_id: session.userId,
      enabled: next.enabled,
      timezone: next.timezone,
      max_per_day: next.maxPerDay,
      min_gap_minutes: next.minGapMinutes,
      windows: next.windows,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(parseApiError(err, 'Impossible d’enregistrer les préférences.'));
  }
}

export async function fetchVapidPublicKey(): Promise<string> {
  const session = await getValidSession();
  const headers = session ? authHeaders(session.accessToken) : baseHeaders();

  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/push_public_config?id=eq.1&select=vapid_public_key`,
    { headers },
  );
  if (!res.ok) throw new Error('Impossible de récupérer la clé publique VAPID.');

  const rows = (await res.json()) as Array<{ vapid_public_key: string }>;
  const key = rows[0]?.vapid_public_key;
  if (!key) throw new Error('Clé VAPID absente côté serveur.');
  return key;
}

export async function registerPushSubscriptionOnCloud(input: {
  endpoint: string;
  p256dh: string;
  auth: string;
  deviceLabel: string;
}): Promise<void> {
  const session = await getValidSession();
  if (!session) throw new Error('Connecte-toi avant d’activer les notifications.');

  const res = await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?on_conflict=endpoint`, {
    method: 'POST',
    headers: {
      ...authHeaders(session.accessToken),
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({
      user_id: session.userId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      device_label: input.deviceLabel,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(parseApiError(err, 'Impossible d’enregistrer cet appareil.'));
  }
}

export async function deletePushSubscriptionOnCloud(endpoint: string): Promise<void> {
  const session = await getValidSession();
  if (!session) return;

  await fetch(
    `${SUPABASE_URL}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`,
    {
      method: 'DELETE',
      headers: authHeaders(session.accessToken),
    },
  );
}

export async function sendMobileTestPush(): Promise<string> {
  const session = await getValidSession();
  if (!session) throw new Error('Session expirée.');

  const res = await fetch(`${SUPABASE_URL}/functions/v1/send-reminders`, {
    method: 'POST',
    headers: authHeaders(session.accessToken),
    body: JSON.stringify({ action: 'test' }),
  });

  const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Erreur test notification (${res.status})`);
  }
  return data.message || 'Notification de test envoyée.';
}

// ── Helpers ────────────────────────────────────────────────────────────────

function assertConfigured(): void {
  if (!isConfigured()) {
    throw new Error('Variables VITE_SUPABASE_URL et VITE_SUPABASE_PUBLISHABLE_KEY manquantes.');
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

function parseApiError(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    const raw = obj.msg ?? obj.error_description ?? obj.message ?? obj.error;
    if (typeof raw === 'string' && raw.trim()) {
      if (/invalid login credentials/i.test(raw)) return 'Email ou mot de passe incorrect.';
      if (/email not confirmed/i.test(raw)) return 'Confirme d’abord ton adresse via l’email reçu.';
      if (/user already registered/i.test(raw)) return 'Ce compte existe déjà (utilise « Se connecter »).';
      return raw;
    }
  }
  return fallback;
}
