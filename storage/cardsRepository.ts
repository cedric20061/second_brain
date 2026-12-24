// storage/cardsRepository.ts
import { getDb } from './db';
import { computeNextReview, type ReviewRating } from '../core/remember/sm2';

export type CardSource = 'highlight' | 'summary' | 'manual';

export interface RememberCard {
  id: number;
  syncId: string;
  pageId: number | null;
  pageTitle: string | null;
  pageUrl: string | null;
  content: string;
  note: string | null;
  source: CardSource;
  createdAt: number;
  dueAt: number;
  updatedAt: number;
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

export interface DirtyCardSyncRow {
  syncId: string;
  pageTitle: string | null;
  pageUrl: string | null;
  content: string;
  note: string | null;
  source: CardSource;
  createdAtIso: string;
  dueAtIso: string;
  interval: number;
  ease: number;
  reps: number;
  deleted: boolean;
}

export interface RemoteCardSyncRow {
  sync_id: string;
  content: string;
  note: string | null;
  source: CardSource;
  page_title: string | null;
  page_url: string | null;
  created_at: string;
  due_at: string;
  interval: number;
  ease: number;
  reps: number;
  updated_at: string;
  deleted: boolean;
}

interface CardRow {
  id: number;
  sync_id: string;
  page_id: number | null;
  page_title: string | null;
  page_url: string | null;
  content: string;
  note: string | null;
  source: CardSource;
  created_at: number | string;
  due_at: number | string;
  updated_at: number | string;
  interval: number | string;
  ease: number | string;
  reps: number;
}

const SELECT_COLUMNS = `
  id, sync_id, page_id, page_title, page_url, content, note, source,
  extract(epoch from created_at) * 1000 AS created_at,
  extract(epoch from due_at) * 1000 AS due_at,
  extract(epoch from updated_at) * 1000 AS updated_at,
  interval, ease, reps
`;

function mapRow(r: CardRow): RememberCard {
  return {
    id: r.id,
    syncId: r.sync_id,
    pageId: r.page_id,
    pageTitle: r.page_title,
    pageUrl: r.page_url,
    content: r.content,
    note: r.note,
    source: r.source,
    createdAt: Number(r.created_at),
    dueAt: Number(r.due_at),
    updatedAt: Number(r.updated_at),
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
    `INSERT INTO cards (page_id, page_title, page_url, content, note, source, dirty, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, TRUE, now())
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
  const whereClause =
    filter === 'due'
      ? 'WHERE deleted_at IS NULL AND due_at <= now()'
      : 'WHERE deleted_at IS NULL';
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
    `SELECT count(*)::int AS count
     FROM cards
     WHERE deleted_at IS NULL AND due_at <= now()`,
  );
  return result.rows[0]?.count ?? 0;
}

/**
 * Retourne la prochaine carte due (en évitant `excludeId` si d'autres cartes sont dues).
 * Si `fallbackAny` est vrai et aucune carte n'est due, retourne la plus proche (utile pour le test).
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
       WHERE deleted_at IS NULL AND due_at <= now() AND id <> $1
       ORDER BY due_at ASC
       LIMIT 1`,
      [excludeId],
    );
    if (otherRes.rows[0]) return mapRow(otherRes.rows[0]);
  }

  const dueRes = await db.query<CardRow>(
    `SELECT ${SELECT_COLUMNS}
     FROM cards
     WHERE deleted_at IS NULL AND due_at <= now()
     ORDER BY due_at ASC
     LIMIT 1`,
  );
  if (dueRes.rows[0]) return mapRow(dueRes.rows[0]);

  if (fallbackAny) {
    const anyRes = await db.query<CardRow>(
      `SELECT ${SELECT_COLUMNS}
       FROM cards
       WHERE deleted_at IS NULL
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
     SET content = $1,
         note = $2,
         updated_at = now(),
         dirty = TRUE
     WHERE id = $3 AND deleted_at IS NULL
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
    `SELECT ${SELECT_COLUMNS} FROM cards WHERE id = $1 AND deleted_at IS NULL`,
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
         due_at = to_timestamp($4 / 1000.0),
         updated_at = now(),
         dirty = TRUE
     WHERE id = $5 AND deleted_at IS NULL
     RETURNING ${SELECT_COLUMNS}`,
    [next.interval, next.ease, next.reps, next.dueAt, id],
  );
  return updated.rows[0] ? mapRow(updated.rows[0]) : null;
}

/**
 * Supprime une carte :
 * - si `softDelete` (compte cloud connecté), pose un tombstone `deleted_at` pour propager la suppression ;
 * - sinon, supprime physiquement la ligne.
 */
export async function deleteCard(id: number, softDelete = false): Promise<void> {
  const db = await getDb();
  if (softDelete) {
    await db.query(
      `UPDATE cards
       SET deleted_at = now(), updated_at = now(), dirty = TRUE
       WHERE id = $1`,
      [id],
    );
  } else {
    await db.query(`DELETE FROM cards WHERE id = $1`, [id]);
  }
}

// ── Opérations de synchronisation Cloud (V3.2) ─────────────────────────────

export async function countDirtyCards(): Promise<number> {
  const db = await getDb();
  const res = await db.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM cards WHERE dirty = TRUE`,
  );
  return res.rows[0]?.count ?? 0;
}

export async function markAllCardsDirty(): Promise<void> {
  const db = await getDb();
  await db.query(`UPDATE cards SET dirty = TRUE WHERE deleted_at IS NULL`);
}

export async function getDirtyCards(): Promise<DirtyCardSyncRow[]> {
  const db = await getDb();
  const res = await db.query<{
    sync_id: string;
    page_title: string | null;
    page_url: string | null;
    content: string;
    note: string | null;
    source: CardSource;
    created_at_iso: string;
    due_at_iso: string;
    interval: number | string;
    ease: number | string;
    reps: number;
    is_deleted: boolean;
  }>(
    `SELECT
       sync_id,
       page_title,
       page_url,
       content,
       note,
       source,
       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_iso,
       to_char(due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS due_at_iso,
       interval,
       ease,
       reps,
       (deleted_at IS NOT NULL) AS is_deleted
     FROM cards
     WHERE dirty = TRUE
     ORDER BY updated_at ASC`,
  );

  return res.rows.map((r) => ({
    syncId: r.sync_id,
    pageTitle: r.page_title,
    pageUrl: r.page_url,
    content: r.content,
    note: r.note,
    source: r.source,
    createdAtIso: r.created_at_iso,
    dueAtIso: r.due_at_iso,
    interval: Number(r.interval),
    ease: Number(r.ease),
    reps: Number(r.reps),
    deleted: Boolean(r.is_deleted),
  }));
}

export async function markCardsSynced(
  pushedRows: Array<{ sync_id: string; updated_at: string; deleted: boolean }>,
): Promise<void> {
  if (pushedRows.length === 0) return;
  const db = await getDb();

  const deletedIds = pushedRows.filter((r) => r.deleted).map((r) => r.sync_id);
  if (deletedIds.length > 0) {
    await db.query(`DELETE FROM cards WHERE sync_id = ANY($1::text[]) AND deleted_at IS NOT NULL`, [
      deletedIds,
    ]);
  }

  for (const row of pushedRows) {
    if (row.deleted) continue;
    await db.query(
      `UPDATE cards
       SET dirty = FALSE,
           updated_at = $2::timestamptz
       WHERE sync_id = $1`,
      [row.sync_id, row.updated_at],
    );
  }
}

export async function applyRemoteCards(remoteCards: RemoteCardSyncRow[]): Promise<number> {
  if (remoteCards.length === 0) return 0;
  const db = await getDb();
  let applied = 0;

  for (const remote of remoteCards) {
    if (remote.deleted) {
      const delRes = await db.query<{ id: number }>(
        `DELETE FROM cards WHERE sync_id = $1 RETURNING id`,
        [remote.sync_id],
      );
      if (delRes.rows.length > 0) applied += 1;
      continue;
    }

    const existingRes = await db.query<{
      id: number;
      dirty: boolean;
      updated_ms: number | string;
    }>(
      `SELECT id, dirty, extract(epoch from updated_at) * 1000 AS updated_ms
       FROM cards
       WHERE sync_id = $1`,
      [remote.sync_id],
    );

    const existing = existingRes.rows[0];
    if (!existing) {
      await db.query(
        `INSERT INTO cards (
           sync_id, page_title, page_url, content, note, source,
           created_at, due_at, interval, ease, reps, updated_at, dirty, deleted_at
         )
         VALUES (
           $1, $2, $3, $4, $5, $6,
           $7::timestamptz, $8::timestamptz, $9, $10, $11, $12::timestamptz, FALSE, NULL
         )`,
        [
          remote.sync_id,
          remote.page_title,
          remote.page_url,
          remote.content,
          remote.note,
          remote.source,
          remote.created_at,
          remote.due_at,
          Number(remote.interval),
          Number(remote.ease),
          Number(remote.reps),
          remote.updated_at,
        ],
      );
      applied += 1;
      continue;
    }

    const remoteMs = new Date(remote.updated_at).getTime();
    const localMs = Number(existing.updated_ms);
    if (!existing.dirty || remoteMs >= localMs) {
      await db.query(
        `UPDATE cards
         SET content = $2,
             note = $3,
             source = $4,
             page_title = $5,
             page_url = $6,
             due_at = $7::timestamptz,
             interval = $8,
             ease = $9,
             reps = $10,
             updated_at = $11::timestamptz,
             deleted_at = NULL,
             dirty = FALSE
         WHERE sync_id = $1`,
        [
          remote.sync_id,
          remote.content,
          remote.note,
          remote.source,
          remote.page_title,
          remote.page_url,
          remote.due_at,
          Number(remote.interval),
          Number(remote.ease),
          Number(remote.reps),
          remote.updated_at,
        ],
      );
      applied += 1;
    }
  }

  return applied;
}
