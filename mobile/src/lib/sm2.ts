// mobile/src/lib/sm2.ts
// Même algorithme SM-2 que l'extension Chrome (core/remember/sm2.ts).

export type ReviewRating = 'forgot' | 'good' | 'easy';
export type CardSource = 'highlight' | 'summary' | 'manual';

export interface MobileCard {
  syncId: string;
  content: string;
  note: string | null;
  source: CardSource;
  pageTitle: string | null;
  pageUrl: string | null;
  createdAt: string; // ISO
  dueAt: string;     // ISO
  updatedAt: string; // ISO
  interval: number;
  ease: number;
  reps: number;
  dirty?: boolean;
  deleted?: boolean;
}

export interface Sm2State {
  interval: number;
  ease: number;
  reps: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_EASE = 1.3;

export function computeNextReview(
  current: Sm2State,
  rating: ReviewRating,
  now = Date.now(),
): Sm2State & { dueAtIso: string } {
  let { interval, ease, reps } = current;

  if (rating === 'forgot') {
    reps = 0;
    interval = 0.5;
    ease = Math.max(MIN_EASE, round2(ease - 0.2));
  } else if (rating === 'good') {
    if (reps === 0) interval = 1;
    else if (reps === 1) interval = 6;
    else interval = Math.max(1, Math.round(interval * ease));
    reps += 1;
  } else {
    if (reps === 0) interval = 3;
    else if (reps === 1) interval = 8;
    else interval = Math.max(2, Math.round(interval * ease * 1.3));
    reps += 1;
    ease = round2(ease + 0.15);
  }

  return {
    interval,
    ease,
    reps,
    dueAtIso: new Date(now + Math.round(interval * DAY_MS)).toISOString(),
  };
}

export function nextGoodHint(card: Pick<MobileCard, 'reps' | 'interval' | 'ease'>): string {
  if (card.reps === 0) return '1 j';
  if (card.reps === 1) return '6 j';
  return `${Math.max(1, Math.round(card.interval * card.ease))} j`;
}

export function nextEasyHint(card: Pick<MobileCard, 'reps' | 'interval' | 'ease'>): string {
  if (card.reps === 0) return '3 j';
  if (card.reps === 1) return '8 j';
  return `${Math.max(2, Math.round(card.interval * card.ease * 1.3))} j`;
}

export function formatDueRelative(dueAtIso: string): string {
  const diff = new Date(dueAtIso).getTime() - Date.now();
  if (diff <= 0) return 'À réviser';
  const hours = Math.round(diff / 3_600_000);
  if (hours < 24) return `Dans ${Math.max(1, hours)} h`;
  const days = Math.round(diff / 86_400_000);
  return `Dans ${days} j`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
