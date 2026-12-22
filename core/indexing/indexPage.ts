// core/indexing/indexPage.ts
import { extractKeywords, type Keyword } from './keywords';
import { buildEmbeddingText, generateEmbedding } from './embeddings';
import { generateSummary } from './summarize';
import { saveKeywords, saveSummary } from '../../storage/pagesRepository';
import { saveEmbedding } from '../../storage/embeddingsRepository';
import type { StoredPage } from '../types';

export interface IndexedPageResult {
  embedding: number[];
  keywords: Keyword[];
  summary: string;
}

// Retourne embedding, mots-clés et résumé — réutilisés immédiatement pour les suggestions
export async function indexPage(page: StoredPage): Promise<IndexedPageResult> {
  const keywords = extractKeywords(`${page.title} ${page.textContent}`);
  await saveKeywords(page.id, keywords);

  const embedding = await generateEmbedding(buildEmbeddingText(page.title, page.textContent));
  await saveEmbedding(page.id, embedding);

  let summary = '';
  try {
    summary = await generateSummary(page.textContent, embedding, page.title, page.lang);
    if (summary) {
      await saveSummary(page.id, summary);
    }
  } catch (err) {
    console.warn('[Second Brain] Échec génération résumé :', err);
  }

  return { embedding, keywords, summary };
}