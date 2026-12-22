// storage/cardsRepository.ts
import { getDb } from './db';
import { computeNextReview, type ReviewRating } from '../core/remember/sm2';

export type CardSource = 'highlight' | 'summary' | 'manual';

export interface RememberCard {
  id: number;
  pageId: number | null;
  pageTitle: string | null;
  pageUrl: string | null;
  content: string;
  note: string | null;
  source: CardSource;
  createdAt: number;
  dueAt: number;
  interval: number;
  ease: number;
  reps: number;
}

export interface CreateCardInput {
  content: string;
  note?: string | null;
  source: CardSource;
  pageId?: number | null;
  pageTitle?: string | null;
  pageUrl?: string | null;
}

interface CardRow {
  id: number;
  page_id: number | null;
  page_title: string | null;
  page_url: string | null;
  content: string;
  note: string | null;
  source: CardSource;
  created_at: number | string;
  due_at: number | string;
  interval: number | string;
  ease: number | string;
  reps: number;
}

const SELECT_COLUMNS = `
  id, page_id, page_title, page_url, content, note, source,
  extract(epoch from created_at) * 1000 AS created_at,
  extract(epoch from due_at) * 1000 AS due_at,
  interval, ease, reps
`;

function mapRow(r: CardRow): RememberCard {
  return {
    id: r.id,
    pageId: r.page_id,
    pageTitle: r.page_title,
    pageUrl: r.page_url,
    content: r.content,
    note: r.note,
    source: r.source,
    createdAt: Number(r.created_at),
    dueAt: Number(r.due_at),
    interval: Number(r.interval),
    ease: Number(r.ease),
    reps: Number(r.reps),
  };
}

export async function createCard(input: CreateCardInput): Promise<RememberCard> {
  const db = await getDb();
  const cleanContent = input.content.trim();
  const cleanNote = input.note?.trim() || null;

  const result = await db.query<CardRow>(
    `INSERT INTO cards (page_id, page_title, page_url, content, note, source)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING ${SELECT_COLUMNS}`,
    [
      input.pageId ?? null,
      input.pageTitle ?? null,
      input.pageUrl ?? null,
      cleanContent,
      cleanNote,
      input.source,
    ],
  );
  return mapRow(result.rows[0]);
}

export async function getCards(filter: 'all' | 'due' = 'all'): Promise<RememberCard[]> {
  const db = await getDb();
  const whereClause = filter === 'due' ? 'WHERE due_at <= now()' : '';
  const orderClause = filter === 'due' ? 'ORDER BY due_at ASC' : 'ORDER BY created_at DESC';

  const result = await db.query<CardRow>(
    `SELECT ${SELECT_COLUMNS}
     FROM cards
     ${whereClause}
     ${orderClause}`,
  );
  return result.rows.map(mapRow);
}

export async function countDueCards(): Promise<number> {
  const db = await getDb();
  const result = await db.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM cards WHERE due_at <= now()`,
  );
  return result.rows[0]?.count ?? 0;
}

/**
 * Retourne la prochaine carte due (en évitant `excludeId` si d'autres cartes sont dues).
 * Si `fallbackAny` est vrai et aucune carte n'est due, retourne la plus récente (utile pour le test).
 */
export async function getNextDueCard(
  excludeId?: number | null,
  fallbackAny = false,
): Promise<RememberCard | null> {
  const db = await getDb();

  if (excludeId != null) {
    const otherRes = await db.query<CardRow>(
      `SELECT ${SELECT_COLUMNS}
       FROM cards
       WHERE due_at <= now() AND id <> $1
       ORDER BY due_at ASC
       LIMIT 1`,
      [excludeId],
    );
    if (otherRes.rows[0]) return mapRow(otherRes.rows[0]);
  }

  const dueRes = await db.query<CardRow>(
    `SELECT ${SELECT_COLUMNS}
     FROM cards
     WHERE due_at <= now()
     ORDER BY due_at ASC
     LIMIT 1`,
  );
  if (dueRes.rows[0]) return mapRow(dueRes.rows[0]);

  if (fallbackAny) {
    const anyRes = await db.query<CardRow>(
      `SELECT ${SELECT_COLUMNS}
       FROM cards
       ORDER BY due_at ASC
       LIMIT 1`,
    );
    if (anyRes.rows[0]) return mapRow(anyRes.rows[0]);
  }

  return null;
}

export async function updateCard(
  id: number,
  patch: { content: string; note?: string | null },
): Promise<RememberCard | null> {
  const db = await getDb();
  const result = await db.query<CardRow>(
    `UPDATE cards
     SET content = $1, note = $2
     WHERE id = $3
     RETURNING ${SELECT_COLUMNS}`,
    [patch.content.trim(), patch.note?.trim() || null, id],
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
}

export async function reviewCard(
  id: number,
  rating: ReviewRating,
): Promise<RememberCard | null> {
  const db = await getDb();
  const existingRes = await db.query<CardRow>(
    `SELECT ${SELECT_COLUMNS} FROM cards WHERE id = $1`,
    [id],
  );
  if (!existingRes.rows[0]) return null;

  const current = mapRow(existingRes.rows[0]);
  const next = computeNextReview(
    { interval: current.interval, ease: current.ease, reps: current.reps },
    rating,
  );

  const updated = await db.query<CardRow>(
    `UPDATE cards
     SET interval = $1,
         ease = $2,
         reps = $3,
         due_at = to_timestamp($4 / 1000.0)
     WHERE id = $5
     RETURNING ${SELECT_COLUMNS}`,
    [next.interval, next.ease, next.reps, next.dueAt, id],
  );
  return updated.rows[0] ? mapRow(updated.rows[0]) : null;
}

export async function deleteCard(id: number): Promise<void> {
  const db = await getDb();
  await db.query(`DELETE FROM cards WHERE id = $1`, [id]);
}
