// storage/reminderStateStorage.ts
// État local persistant des rappels Remember (survit aux redémarrages du Service Worker MV3).
import { getLocalDateKey } from '../core/remember/scheduler';

const STATE_KEY = 'sb_reminder_state';
const NOTIF_MAP_KEY = 'sb_reminder_notifications';

export interface ReminderRuntimeState {
  dateKey: string;
  sentCount: number;
  lastSentAt: number | null;
  nextScheduledAt: number | null;
  lastCardId: number | null;
}

export interface NotificationCardBinding {
  cardId: number;
  pageUrl: string | null;
  createdAt: number;
}

type NotificationMap = Record<string, NotificationCardBinding>;

function defaultState(now = Date.now()): ReminderRuntimeState {
  return {
    dateKey: getLocalDateKey(now),
    sentCount: 0,
    lastSentAt: null,
    nextScheduledAt: null,
    lastCardId: null,
  };
}

export async function getReminderState(now = Date.now()): Promise<ReminderRuntimeState> {
  const todayKey = getLocalDateKey(now);
  try {
    const res = await browser.storage.local.get(STATE_KEY);
    const stored = res[STATE_KEY] as Partial<ReminderRuntimeState> | undefined;
    if (!stored) return defaultState(now);

    const sameDay = stored.dateKey === todayKey;
    return {
      dateKey: todayKey,
      sentCount: sameDay ? Math.max(0, Number(stored.sentCount ?? 0)) : 0,
      lastSentAt: stored.lastSentAt ?? null,
      nextScheduledAt: stored.nextScheduledAt ?? null,
      lastCardId: stored.lastCardId ?? null,
    };
  } catch {
    return defaultState(now);
  }
}

export async function updateReminderState(
  patch: Partial<ReminderRuntimeState>,
  now = Date.now(),
): Promise<ReminderRuntimeState> {
  const current = await getReminderState(now);
  const next: ReminderRuntimeState = {
    ...current,
    ...patch,
    dateKey: getLocalDateKey(now),
  };
  await browser.storage.local.set({ [STATE_KEY]: next });
  return next;
}

export async function bindNotificationToCard(
  notificationId: string,
  binding: Omit<NotificationCardBinding, 'createdAt'>,
): Promise<void> {
  const map = await getNotificationMap();
  // Nettoie les entrées de plus de 48h pour garder un stockage borné
  const cutoff = Date.now() - 48 * 3_600_000;
  const cleaned: NotificationMap = {};
  for (const [id, entry] of Object.entries(map)) {
    if (entry.createdAt >= cutoff) cleaned[id] = entry;
  }
  cleaned[notificationId] = { ...binding, createdAt: Date.now() };
  await browser.storage.local.set({ [NOTIF_MAP_KEY]: cleaned });
}

export async function consumeNotificationBinding(
  notificationId: string,
): Promise<NotificationCardBinding | null> {
  const map = await getNotificationMap();
  const binding = map[notificationId] ?? null;
  if (binding) {
    delete map[notificationId];
    await browser.storage.local.set({ [NOTIF_MAP_KEY]: map });
  }
  return binding;
}

async function getNotificationMap(): Promise<NotificationMap> {
  try {
    const res = await browser.storage.local.get(NOTIF_MAP_KEY);
    const stored = res[NOTIF_MAP_KEY] as NotificationMap | undefined;
    return stored && typeof stored === 'object' ? { ...stored } : {};
  } catch {
    return {};
  }
}
