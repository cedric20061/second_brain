// supabase/functions/send-reminders/index.ts
// Edge Function Second Brain (V3.2) :
// 1. Appelée toutes les 15 min par pg_cron (authentifiée via x-cron-secret depuis Supabase Vault)
//    pour envoyer des cartes Remember dues à des moments pseudo-aléatoires dans les plages horaires locales.
// 2. Appelée depuis la PWA mobile (action: "test", authentifiée par JWT utilisateur) pour tester le Web Push.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import postgres from 'npm:postgres@3.4.5';
import { createClient } from 'npm:@supabase/supabase-js@2.50.0';
import {
  buildWebPushRequest,
  type PushSubscriptionKeys,
  type VapidCredentials,
} from './webpush.ts';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const CRON_INTERVAL_MINUTES = 15;

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, {
  prepare: false,
  max: 2,
});

interface RuntimeSecrets {
  cronSecret: string;
  vapid: VapidCredentials;
  signingKey: CryptoKey;
}

interface ReminderWindow {
  startHour: number;
  endHour: number;
}

interface EligibleUserRow {
  user_id: string;
  timezone: string;
  max_per_day: number;
  min_gap_minutes: number;
  windows: ReminderWindow[] | string;
  sent_date: string | null;
  sent_today: number;
  last_sent_at: string | Date | null;
  last_card_sync_id: string | null;
}

interface SubscriptionRow extends PushSubscriptionKeys {
  id: string;
  user_id: string;
}

interface CardRow {
  sync_id: string;
  content: string;
  note: string | null;
  page_title: string | null;
  page_url: string | null;
}

let secretsPromise: Promise<RuntimeSecrets> | null = null;

function getRuntimeSecrets(): Promise<RuntimeSecrets> {
  if (!secretsPromise) {
    secretsPromise = (async () => {
      const rows = await sql<{ name: string; decrypted_secret: string }[]>`
        select name, decrypted_secret
        from vault.decrypted_secrets
        where name in ('cron_secret', 'vapid_public_key', 'vapid_private_jwk')
      `;

      const map = new Map(rows.map((r) => [r.name, r.decrypted_secret]));
      const cronSecret = map.get('cron_secret');
      const publicKey = map.get('vapid_public_key');
      const privateJwkRaw = map.get('vapid_private_jwk');

      if (!cronSecret || !publicKey || !privateJwkRaw) {
        throw new Error('Missing push secrets in Supabase Vault');
      }

      const privateJwk = JSON.parse(privateJwkRaw) as JsonWebKey;
      const signingKey = await crypto.subtle.importKey(
        'jwk',
        privateJwk,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign'],
      );

      return {
        cronSecret,
        vapid: {
          subject: 'mailto:remember@second-brain.app',
          publicKey,
          privateJwk,
        },
        signingKey,
      };
    })().catch((err) => {
      secretsPromise = null;
      throw err;
    });
  }
  return secretsPromise;
}

function getPublishableKey(): string {
  const rawJson = Deno.env.get('SUPABASE_PUBLISHABLE_KEYS');
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as Record<string, string>;
      if (parsed.default) return parsed.default;
      const first = Object.values(parsed)[0];
      if (first) return first;
    } catch {
      // fallback below
    }
  }
  return Deno.env.get('SUPABASE_ANON_KEY') ?? '';
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json',
    },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const secrets = await getRuntimeSecrets();
    const cronHeader = req.headers.get('x-cron-secret');

    // 1. Mode planifié pg_cron
    if (cronHeader !== null) {
      if (!timingSafeEqualStr(cronHeader, secrets.cronSecret)) {
        return jsonResponse({ error: 'Invalid cron secret' }, 401);
      }
      const summary = await runScheduledReminders(secrets);
      return jsonResponse({ ok: true, mode: 'cron', ...summary });
    }

    // 2. Mode test utilisateur authentifié depuis la PWA mobile
    const authHeader = req.headers.get('Authorization') ?? '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!bearerMatch) {
      return jsonResponse({ error: 'Missing Authorization Bearer token' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const publishableKey = getPublishableKey();
    const supabase = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: authErr } = await supabase.auth.getUser(bearerMatch[1]);
    if (authErr || !userData?.user) {
      return jsonResponse({ error: 'Invalid or expired user token' }, 401);
    }

    const testResult = await runTestPushForUser(userData.user.id, secrets);
    return jsonResponse({ ok: true, mode: 'test', ...testResult });
  } catch (err) {
    console.error('[send-reminders] Unhandled error:', err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Internal error' },
      500,
    );
  }
});

// ── Exécution périodique pg_cron ───────────────────────────────────────────

async function runScheduledReminders(secrets: RuntimeSecrets) {
  const now = new Date();

  // Utilisateurs ayant activé les rappels ET possédant au moins 1 appareil inscrit
  // (inclut aussi les utilisateurs qui ont inscrit un appareil sans avoir encore créé de ligne reminder_settings)
  const users = await sql<EligibleUserRow[]>`
    select
      u.user_id,
      coalesce(rs.timezone, 'Europe/Paris') as timezone,
      coalesce(rs.max_per_day, 3) as max_per_day,
      coalesce(rs.min_gap_minutes, 45) as min_gap_minutes,
      coalesce(rs.windows, '[{"startHour":9,"endHour":12},{"startHour":14,"endHour":19}]'::jsonb) as windows,
      rs.sent_date::text as sent_date,
      coalesce(rs.sent_today, 0) as sent_today,
      rs.last_sent_at,
      rs.last_card_sync_id
    from (
      select distinct user_id from public.push_subscriptions
    ) u
    left join public.reminder_settings rs on rs.user_id = u.user_id
    where coalesce(rs.enabled, true) = true
      and coalesce(rs.max_per_day, 3) > 0
  `;

  let evaluated = 0;
  let notifiedUsers = 0;
  let pushedDevices = 0;
  let expiredCleaned = 0;

  for (const user of users) {
    evaluated += 1;
    const windows = parseWindows(user.windows);
    if (windows.length === 0) continue;

    const clock = getLocalClock(now, user.timezone);
    const sentToday = user.sent_date === clock.dateKey ? Number(user.sent_today) : 0;
    if (sentToday >= user.max_per_day) continue;

    if (user.last_sent_at) {
      const lastSentMs = new Date(user.last_sent_at).getTime();
      if (now.getTime() - lastSentMs < user.min_gap_minutes * 60_000) {
        continue;
      }
    }

    const { inWindow, remainingMinutes } = evaluateWindows(clock.minuteOfDay, windows);
    if (!inWindow || remainingMinutes <= 0) continue;

    // Tirage pseudo-aléatoire pondéré pour répartir naturellement les rappels restants sur la journée
    const remainingQuota = user.max_per_day - sentToday;
    const ticksLeft = Math.max(1, remainingMinutes / CRON_INTERVAL_MINUTES);
    const probability = Math.min(1, remainingQuota / ticksLeft);
    if (Math.random() >= probability) continue;

    const dueInfo = await pickDueCardForUser(user.user_id, user.last_card_sync_id);
    if (!dueInfo) continue;

    const subs = await sql<SubscriptionRow[]>`
      select id, user_id, endpoint, p256dh, auth
      from public.push_subscriptions
      where user_id = ${user.user_id}::uuid
    `;
    if (subs.length === 0) continue;

    const payload = buildCardPushPayload(dueInfo.card, dueInfo.dueCount, false);
    const delivery = await deliverToSubscriptions(subs, payload, secrets);
    pushedDevices += delivery.delivered;
    expiredCleaned += delivery.removed;

    if (delivery.delivered > 0) {
      notifiedUsers += 1;
      await sql`
        insert into public.reminder_settings (
          user_id, sent_date, sent_today, last_sent_at, last_card_sync_id
        )
        values (
          ${user.user_id}::uuid,
          ${clock.dateKey}::date,
          ${sentToday + 1},
          now(),
          ${dueInfo.card.sync_id}::uuid
        )
        on conflict (user_id) do update set
          sent_date = excluded.sent_date,
          sent_today = excluded.sent_today,
          last_sent_at = excluded.last_sent_at,
          last_card_sync_id = excluded.last_card_sync_id
      `;
    }
  }

  return { evaluated, notifiedUsers, pushedDevices, expiredCleaned };
}

// ── Test immédiat depuis la PWA mobile ─────────────────────────────────────

async function runTestPushForUser(userId: string, secrets: RuntimeSecrets) {
  const subs = await sql<SubscriptionRow[]>`
    select id, user_id, endpoint, p256dh, auth
    from public.push_subscriptions
    where user_id = ${userId}::uuid
  `;

  if (subs.length === 0) {
    return {
      delivered: 0,
      removed: 0,
      message: 'Aucun appareil mobile inscrit aux notifications sur ce compte.',
    };
  }

  const dueInfo = await pickDueCardForUser(userId, null);
  let card = dueInfo?.card ?? null;
  const dueCount = dueInfo?.dueCount ?? 0;

  if (!card) {
    const anyCards = await sql<CardRow[]>`
      select sync_id, content, note, page_title, page_url
      from public.cards
      where user_id = ${userId}::uuid and deleted = false
      order by due_at asc
      limit 1
    `;
    card = anyCards[0] ?? null;
  }

  const payload = card
    ? buildCardPushPayload(card, Math.max(1, dueCount), true)
    : {
        type: 'remember-demo',
        syncId: null,
        title: '✦ Remember (test)',
        body: 'Les notifications mobiles Second Brain fonctionnent ! Crée ta première carte pour démarrer.',
        note: null,
        pageTitle: null,
        pageUrl: null,
        dueCount: 0,
      };

  const delivery = await deliverToSubscriptions(subs, payload, secrets);
  return {
    delivered: delivery.delivered,
    removed: delivery.removed,
    message:
      delivery.delivered > 0
        ? `Notification envoyée à ${delivery.delivered} appareil(s).`
        : 'Échec de livraison Push (réactive les notifications sur cet appareil).',
  };
}

// ── Sélection de carte & livraison Web Push ────────────────────────────────

async function pickDueCardForUser(
  userId: string,
  excludeSyncId: string | null,
): Promise<{ card: CardRow; dueCount: number } | null> {
  const countRes = await sql<{ count: number }[]>`
    select count(*)::int as count
    from public.cards
    where user_id = ${userId}::uuid
      and deleted = false
      and due_at <= now()
  `;
  const dueCount = countRes[0]?.count ?? 0;
  if (dueCount === 0) return null;

  if (excludeSyncId && dueCount > 1) {
    const otherRes = await sql<CardRow[]>`
      select sync_id, content, note, page_title, page_url
      from public.cards
      where user_id = ${userId}::uuid
        and deleted = false
        and due_at <= now()
        and sync_id <> ${excludeSyncId}::uuid
      order by due_at asc
      limit 1
    `;
    if (otherRes[0]) return { card: otherRes[0], dueCount };
  }

  const firstRes = await sql<CardRow[]>`
    select sync_id, content, note, page_title, page_url
    from public.cards
    where user_id = ${userId}::uuid
      and deleted = false
      and due_at <= now()
    order by due_at asc
    limit 1
  `;
  return firstRes[0] ? { card: firstRes[0], dueCount } : null;
}

function buildCardPushPayload(card: CardRow, dueCount: number, isTest: boolean) {
  const clean = card.content.replace(/\s+/g, ' ').trim();
  const body = clean.length > 200 ? `${clean.slice(0, 197)}…` : clean;
  return {
    type: 'remember-card',
    syncId: card.sync_id,
    title: isTest ? '✦ Remember (test)' : '✦ Remember — À réviser',
    body,
    note: card.note,
    pageTitle: card.page_title,
    pageUrl: card.page_url,
    dueCount,
  };
}

async function deliverToSubscriptions(
  subs: SubscriptionRow[],
  payload: unknown,
  secrets: RuntimeSecrets,
): Promise<{ delivered: number; removed: number }> {
  let delivered = 0;
  let removed = 0;

  await Promise.all(
    subs.map(async (sub) => {
      try {
        const pushReq = await buildWebPushRequest(
          sub,
          payload,
          secrets.vapid,
          secrets.signingKey,
        );
        const res = await fetch(pushReq.url, {
          method: 'POST',
          headers: pushReq.headers,
          body: pushReq.body as unknown as BodyInit,
        });

        if (res.status >= 200 && res.status < 300) {
          delivered += 1;
        } else if (res.status === 404 || res.status === 410) {
          removed += 1;
          await sql`delete from public.push_subscriptions where id = ${sub.id}::uuid`;
        } else {
          const errText = await res.text().catch(() => '');
          console.warn(`[send-reminders] Push HTTP ${res.status}:`, errText.slice(0, 200));
        }
      } catch (err) {
        console.warn('[send-reminders] Push send failed:', err);
      }
    }),
  );

  return { delivered, removed };
}

// ── Utilitaires Fuseaux horaires & Plages ──────────────────────────────────

function parseWindows(raw: ReminderWindow[] | string): ReminderWindow[] {
  const arr = typeof raw === 'string' ? (JSON.parse(raw) as ReminderWindow[]) : raw;
  if (!Array.isArray(arr)) return [];
  return arr
    .map((w) => ({
      startHour: Math.max(0, Math.min(23, Math.floor(Number(w.startHour)))),
      endHour: Math.max(1, Math.min(24, Math.floor(Number(w.endHour)))),
    }))
    .filter((w) => Number.isFinite(w.startHour) && Number.isFinite(w.endHour) && w.endHour > w.startHour)
    .sort((a, b) => a.startHour - b.startHour);
}

function getLocalClock(now: Date, timeZone: string): { dateKey: string; minuteOfDay: number } {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'Europe/Paris',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Paris',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  }

  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
  const hour = Number(parts.hour ?? 0) % 24;
  const minute = Number(parts.minute ?? 0);
  return { dateKey, minuteOfDay: hour * 60 + minute };
}

function evaluateWindows(
  minuteOfDay: number,
  windows: ReminderWindow[],
): { inWindow: boolean; remainingMinutes: number } {
  let inWindow = false;
  let remainingMinutes = 0;

  for (const w of windows) {
    const startMin = w.startHour * 60;
    const endMin = w.endHour * 60;
    if (minuteOfDay >= startMin && minuteOfDay < endMin) {
      inWindow = true;
    }
    if (endMin > minuteOfDay) {
      remainingMinutes += endMin - Math.max(startMin, minuteOfDay);
    }
  }

  return { inWindow, remainingMinutes };
}
