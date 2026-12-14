// core/remember/sm2.ts
// Algorithme de répétition espacée SM-2 adapté aux cartes « Remember ».

export type ReviewRating = 'forgot' | 'good' | 'easy';

export interface Sm2State {
  interval: number; // en jours
  ease: number;     // facteur de facilité (>= 1.3)
  reps: number;     // nombre de réussites consécutives
}

export interface Sm2Result extends Sm2State {
  dueAt: number; // timestamp ms de la prochaine révision
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_EASE = 1.3;

export function computeNextReview(
  current: Sm2State,
  rating: ReviewRating,
  now = Date.now(),
): Sm2Result {
  let { interval, ease, reps } = current;

  if (rating === 'forgot') {
    reps = 0;
    interval = 0.5; // revoir dans 12 heures
    ease = Math.max(MIN_EASE, round2(ease - 0.2));
  } else if (rating === 'good') {
    if (reps === 0) {
      interval = 1;
    } else if (reps === 1) {
      interval = 6;
    } else {
      interval = Math.max(1, Math.round(interval * ease));
    }
    reps += 1;
  } else {
    // rating === 'easy'
    if (reps === 0) {
      interval = 3;
    } else if (reps === 1) {
      interval = 8;
    } else {
      interval = Math.max(2, Math.round(interval * ease * 1.3));
    }
    reps += 1;
    ease = round2(ease + 0.15);
  }

  return {
    interval,
    ease,
    reps,
    dueAt: now + Math.round(interval * DAY_MS),
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
