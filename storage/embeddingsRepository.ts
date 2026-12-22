// storage/embeddingsRepository.ts
import { getDb } from './db';

export async function saveEmbedding(pageId: number, embedding: number[]): Promise<void> {
  const db = await getDb();
  // pgvector attend une syntaxe '[0.1,0.2,...]' en texte
  const vectorLiteral = `[${embedding.join(',')}]`;

  await db.query(
    `INSERT INTO page_embeddings (page_id, embedding)
     VALUES ($1, $2)
     ON CONFLICT (page_id) DO UPDATE SET embedding = EXCLUDED.embedding`,
    [pageId, vectorLiteral]
  );
}

export async function hasAnyEmbeddings(): Promise<boolean> {
  const db = await getDb();
  const result = await db.query<{ exists: number }>(
    `SELECT 1 AS exists FROM page_embeddings LIMIT 1`
  );
  return result.rows.length > 0;
}

export async function findSimilarPages(embedding: number[], limit = 20) {
  const db = await getDb();
  const vectorLiteral = `[${embedding.join(',')}]`;

  const result = await db.query<{
    id: number;
    title: string;
    url: string;
    excerpt: string;
    summary: string | null;
    keywords: Array<{ term: string; score: number }> | null;
    site_name: string | null;
    captured_at: number;
    similarity: number;
  }>(
    `SELECT
       p.id, p.title, p.url, p.excerpt, p.summary, p.keywords, p.site_name,
       extract(epoch from p.captured_at) * 1000 AS captured_at,
       1 - (pe.embedding <=> $1) AS similarity
     FROM page_embeddings pe
     JOIN pages p ON p.id = pe.page_id
     ORDER BY pe.embedding <=> $1
     LIMIT $2`,
    [vectorLiteral, limit]
  );

  // Normalize numeric fields returned by PGlite
  return result.rows.map((r) => ({
    ...r,
    captured_at: Number(r.captured_at),
    similarity: Number(r.similarity),
  }));
}