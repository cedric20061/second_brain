// core/remember/scheduler.ts
// Planification pseudo-aléatoire des rappels Remember dans les plages horaires autorisées.
// Logique pure (sans API chrome.*) pour rester facilement testable.

export interface ReminderWindow {
  startHour: number; // 0..23
  endHour: number;   // 1..24 (> startHour)
}

export interface ReminderSettings {
  enabled: boolean;
  notificationsEnabled: boolean;
  newTabCardEnabled: boolean;
  maxPerDay: number;
  minGapMinutes: number;
  windows: ReminderWindow[];
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: true,
  notificationsEnabled: true,
  newTabCardEnabled: true,
  maxPerDay: 3,
  minGapMinutes: 45,
  windows: [
    { startHour: 9, endHour: 12 },
    { startHour: 14, endHour: 19 },
  ],
};

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Clé de date locale YYYY-MM-DD (évite les décalages UTC à minuit). */
export function getLocalDateKey(timestamp = Date.now()): string {
  const d = new Date(timestamp);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Nettoie, borne et trie les plages horaires (fusionne aussi les chevauchements). */
export function normalizeReminderWindows(windows: ReminderWindow[]): ReminderWindow[] {
  const valid = windows
    .map((w) => ({
      startHour: Math.max(0, Math.min(23, Math.floor(Number(w.startHour)))),
      endHour: Math.max(1, Math.min(24, Math.floor(Number(w.endHour)))),
    }))
    .filter((w) => Number.isFinite(w.startHour) && Number.isFinite(w.endHour) && w.endHour > w.startHour)
    .sort((a, b) => a.startHour - b.startHour);

  const merged: ReminderWindow[] = [];
  for (const win of valid) {
    const prev = merged[merged.length - 1];
    if (prev && win.startHour <= prev.endHour) {
      prev.endHour = Math.max(prev.endHour, win.endHour);
    } else {
      merged.push({ ...win });
    }
  }
  return merged;
}

/** Vérifie si l'instant `timestamp` tombe dans l'une des plages horaires autorisées. */
export function isWithinReminderWindows(
  timestamp: number,
  windows: ReminderWindow[],
): boolean {
  const normalized = normalizeReminderWindows(windows);
  if (normalized.length === 0) return false;

  const d = new Date(timestamp);
  const hourDecimal = d.getHours() + d.getMinutes() / 60;
  return normalized.some((w) => hourDecimal >= w.startHour && hourDecimal < w.endHour);
}

interface TimeSlot {
  start: number;
  end: number;
}

function buildDaySlots(baseDay: Date, windows: ReminderWindow[]): TimeSlot[] {
  const year = baseDay.getFullYear();
  const month = baseDay.getMonth();
  const day = baseDay.getDate();

  return windows.map((w) => ({
    start: new Date(year, month, day, w.startHour, 0, 0, 0).getTime(),
    end: new Date(year, month, day, w.endHour, 0, 0, 0).getTime(),
  }));
}

/**
 * Calcule le prochain timestamp (ms) pseudo-aléatoire d'un rappel notification.
 * - Respecte les plages horaires autorisées
 * - Respecte le quota journalier (`maxPerDay`) et l'écart minimum (`minGapMinutes`)
 * - Répartit aléatoirement les rappels restants sur les créneaux disponibles
 * Retourne `null` si les rappels notification sont désactivés ou sans plage valide.
 */
export function computeNextReminderTime(
  now: number,
  settings: ReminderSettings,
  sentToday: number,
  lastSentAt: number | null,
  rng: () => number = Math.random,
): number | null {
  if (!settings.enabled || !settings.notificationsEnabled || settings.maxPerDay <= 0) {
    return null;
  }

  const windows = normalizeReminderWindows(settings.windows);
  if (windows.length === 0) return null;

  const minGapMs = Math.max(5, settings.minGapMinutes) * MINUTE_MS;
  // Au minimum 1 minute dans le futur (contrainte pratique chrome.alarms)
  const earliestAllowed = Math.max(
    now + MINUTE_MS,
    lastSentAt ? lastSentAt + minGapMs : now + MINUTE_MS,
  );

  const remainingToday = settings.maxPerDay - sentToday;
  const todayDate = new Date(now);

  if (remainingToday > 0) {
    const todaySlots = buildDaySlots(todayDate, windows)
      .map((s) => ({ start: Math.max(s.start, earliestAllowed), end: s.end }))
      .filter((s) => s.end - s.start >= MINUTE_MS);

    if (todaySlots.length > 0) {
      return pickRandomTimestampInSlots(todaySlots, remainingToday, rng);
    }
  }

  // Sinon, planifier dans la première plage disponible de demain
  const tomorrow = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() + 1);
  const tomorrowSlots = buildDaySlots(tomorrow, windows)
    .map((s) => ({ start: Math.max(s.start, earliestAllowed), end: s.end }))
    .filter((s) => s.end - s.start >= MINUTE_MS);

  if (tomorrowSlots.length === 0) return null;
  return pickRandomTimestampInSlots(tomorrowSlots, settings.maxPerDay, rng);
}

function pickRandomTimestampInSlots(
  slots: TimeSlot[],
  remainingCount: number,
  rng: () => number,
): number {
  const totalAvailableMs = slots.reduce((sum, s) => sum + (s.end - s.start), 0);
  // Découpe le budget restant en tranches pour éviter que tous les rappels arrivent en même temps
  const sliceMs = Math.max(
    MINUTE_MS,
    Math.min(totalAvailableMs, Math.floor(totalAvailableMs / Math.max(1, remainingCount))),
  );

  // Tirage aléatoire dans [10 %, 95 %] de la tranche (avec borne max de 3h pour rester réactif)
  const cappedSlice = Math.min(sliceMs, 3 * HOUR_MS);
  const ratio = 0.1 + clamp01(rng()) * 0.85;
  let offsetMs = Math.floor(cappedSlice * ratio);

  for (const slot of slots) {
    const slotDuration = slot.end - slot.start;
    if (offsetMs <= slotDuration) {
      return slot.start + offsetMs;
    }
    offsetMs -= slotDuration;
  }

  const last = slots[slots.length - 1];
  return Math.max(last.start, last.end - MINUTE_MS);
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}
