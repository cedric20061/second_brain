// storage/pagesRepository.ts
import { getDb } from './db';
import type { ExtractedPage, StoredPage } from '../core/types';
import type { Keyword } from '../core/indexing/keywords';

/** Limite de texte stocké par page (l'embedding n'utilise que 2 000 caractères). */
export const MAX_STORED_TEXT_LENGTH = 8000;

export interface RecentPage {
  id: number;
  url: string;
  title: string;
  excerpt: string | null;
  summary: string | null;
  clusterId: number | null;
  capturedAt: number;
  pinned: boolean;
}

export interface StoredPageMeta extends StoredPage {
  pinned: boolean;
  contentHash: string | null;
  summary: string | null;
}

export async function savePage(
  page: ExtractedPage,
  contentHash?: string,
): Promise<StoredPage> {
  const db = await getDb();
  const truncatedText = page.textContent.slice(0, MAX_STORED_TEXT_LENGTH);

  // ON CONFLICT : si l'URL existe déjà, on met à jour contenu + last_accessed_at
  const result = await db.query<StoredPage>(
    `INSERT INTO pages (url, title, text_content, excerpt, site_name, byline, lang, captured_at, last_accessed_at, content_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8 / 1000.0), to_timestamp($8 / 1000.0), $9)
     ON CONFLICT (url) DO UPDATE SET
       title = EXCLUDED.title,
       text_content = EXCLUDED.text_content,
       excerpt = EXCLUDED.excerpt,
       captured_at = EXCLUDED.captured_at,
       last_accessed_at = EXCLUDED.last_accessed_at,
       content_hash = COALESCE(EXCLUDED.content_hash, pages.content_hash)
     RETURNING id, url, title, text_content AS "textContent", excerpt,
               site_name AS "siteName", byline, lang,
               extract(epoch from captured_at) * 1000 AS "capturedAt"`,
    [
      page.url,
      page.title,
      truncatedText,
      page.excerpt,
      page.siteName,
      page.byline,
      page.lang,
      page.capturedAt,
      contentHash ?? null,
    ]
  );
  const row = result.rows[0];
  return row ? { ...row, capturedAt: Number(row.capturedAt) } : row;
}

export async function getPageByUrl(url: string): Promise<StoredPageMeta | null> {
  const db = await getDb();
  const result = await db.query<StoredPageMeta>(
    `SELECT id, url, title, text_content AS "textContent", excerpt, summary,
            site_name AS "siteName", byline, lang,
            pinned, content_hash AS "contentHash",
            extract(epoch from captured_at) * 1000 AS "capturedAt"
     FROM pages WHERE url = $1`,
    [url]
  );
  const row = result.rows[0];
  return row ? { ...row, capturedAt: Number(row.capturedAt) } : null;
}

export async function getPageByContentHash(contentHash: string): Promise<StoredPageMeta | null> {
  const db = await getDb();
  const result = await db.query<StoredPageMeta>(
    `SELECT id, url, title, text_content AS "textContent", excerpt, summary,
            site_name AS "siteName", byline, lang,
            pinned, content_hash AS "contentHash",
            extract(epoch from captured_at) * 1000 AS "capturedAt"
     FROM pages WHERE content_hash = $1
     LIMIT 1`,
    [contentHash]
  );
  const row = result.rows[0];
  return row ? { ...row, capturedAt: Number(row.capturedAt) } : null;
}

export async function countPages(): Promise<number> {
  const db = await getDb();
  const result = await db.query<{ count: number }>(`SELECT count(*)::int FROM pages`);
  return result.rows[0].count;
}

export async function saveKeywords(pageId: number, keywords: Keyword[]): Promise<void> {
  const db = await getDb();
  await db.query(`UPDATE pages SET keywords = $1 WHERE id = $2`, [
    JSON.stringify(keywords),
    pageId,
  ]);
}

export async function saveSummary(pageId: number, summary: string): Promise<void> {
  const db = await getDb();
  await db.query(`UPDATE pages SET summary = $1 WHERE id = $2`, [summary, pageId]);
}

export async function getRecentPages(limit = 50, offset = 0): Promise<RecentPage[]> {
  const db = await getDb();
  const result = await db.query<{
    id: number; url: string; title: string;
    excerpt: string | null; summary: string | null; cluster_id: number | null;
    captured_at: number; pinned: boolean;
  }>(
    `SELECT id, url, title, excerpt, summary, cluster_id, pinned,
            extract(epoch from captured_at) * 1000 AS captured_at
     FROM pages
     ORDER BY captured_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
  return result.rows.map((r) => ({
    id: r.id,
    url: r.url,
    title: r.title,
    excerpt: r.excerpt,
    summary: r.summary ?? null,
    clusterId: r.cluster_id,
    capturedAt: Number(r.captured_at),
    pinned: Boolean(r.pinned),
  }));
}

export async function touchPage(id: number): Promise<void> {
  const db = await getDb();
  await db.query(`UPDATE pages SET last_accessed_at = now() WHERE id = $1`, [id]);
}

export async function togglePin(id: number): Promise<boolean> {
  const db = await getDb();
  const result = await db.query<{ pinned: boolean }>(
    `UPDATE pages
     SET pinned = NOT pinned, last_accessed_at = now()
     WHERE id = $1
     RETURNING pinned`,
    [id]
  );
  return Boolean(result.rows[0]?.pinned);
}

/**
 * Supprime les pages non épinglées qui n'ont pas été consultées depuis plus de `days` jours.
 * Retourne le nombre de pages supprimées.
 */
export async function purgeOldPages(days: number): Promise<number> {
  if (days <= 0) return 0;
  const db = await getDb();
  const result = await db.query<{ id: number }>(
    `DELETE FROM pages
     WHERE pinned = FALSE
       AND COALESCE(last_accessed_at, captured_at) < now() - ($1 || ' days')::interval
     RETURNING id`,
    [String(Math.floor(days))]
  );
  return result.rows.length;
}

// Delete a page by ID
export async function deletePage(id: number): Promise<void> {
  const db = await getDb();
  await db.query(`DELETE FROM pages WHERE id = $1`, [id]);
  // pgvector cascade delete on page_embeddings via ON DELETE CASCADE
}