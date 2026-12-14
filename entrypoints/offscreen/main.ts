// entrypoints/offscreen/main.ts
// Document Offscreen persistant : héberge PGlite (WASM) et Transformers.js hors du Service Worker MV3.
import type {
  ExtensionMessage,
  ExtensionResponse,
  OffscreenMessage,
} from '../../messaging/messageTypes';
import {
  savePage,
  getPageByUrl,
  getPageByContentHash,
  getRecentPages,
  deletePage,
  touchPage,
  togglePin,
  purgeOldPages,
} from '../../storage/pagesRepository';
import { indexPage } from '../../core/indexing/indexPage';
import { findClosestSentence } from '../../core/indexing/summarize';
import { hybridSearch } from '../../core/search/hybridSearch';
import { findSimilarPages } from '../../storage/embeddingsRepository';
import { runClustering } from '../../core/graph/clustering';
import { buildKnowledgeGraph } from '../../core/graph/buildGraph';
import { getStats } from '../../storage/statsRepository';
import {
  createCard,
  getCards,
  countDueCards,
  updateCard,
  reviewCard,
  deleteCard,
} from '../../storage/cardsRepository';
import { computeContentHash, normalizeUrl } from '../../core/extraction/urlNormalizer';
import type { SearchResult } from '../../core/types';

let graphCache: { data: Awaited<ReturnType<typeof buildKnowledgeGraph>>; at: number } | null = null;
const GRAPH_TTL = 10 * 60 * 1000;

browser.runtime.onMessage.addListener(
  (message: unknown, _sender, sendResponse: (r: ExtensionResponse) => void) => {
    const msg = message as Partial<OffscreenMessage> | null;
    if (!msg || msg.target !== 'offscreen' || !msg.type) {
      return false;
    }

    handleOffscreenMessage(msg as OffscreenMessage)
      .then(sendResponse)
      .catch((err) => sendResponse({ type: 'ERROR', message: (err as Error).message }));

    return true;
  },
);

async function handleOffscreenMessage(message: OffscreenMessage): Promise<ExtensionResponse> {
  switch (message.type) {
    case 'CAPTURE_PAGE':
      return handleCapture(message.payload);

    case 'CHECK_PAGE_STATUS': {
      const normalized = normalizeUrl(message.payload.url);
      const existing = await getPageByUrl(normalized);
      return {
        type: 'PAGE_STATUS',
        captured: Boolean(existing),
        domain: null,
        blacklisted: false,
        summary: existing?.summary ?? null,
      };
    }

    case 'SEARCH': {
      const results = await hybridSearch(message.payload.query, message.payload.limit ?? 15);
      return { type: 'SEARCH_RESULTS', results };
    }

    case 'BUILD_GRAPH': {
      const limit = message.payload?.limit ?? 300;
      if (graphCache && Date.now() - graphCache.at < GRAPH_TTL) {
        return { type: 'GRAPH_DATA', graph: graphCache.data };
      }
      await runClustering(limit);
      const graph = await buildKnowledgeGraph(limit);
      graphCache = { data: graph, at: Date.now() };
      return { type: 'GRAPH_DATA', graph };
    }

    case 'GET_STATS': {
      const stats = await getStats();
      return { type: 'STATS_DATA', stats };
    }

    case 'GET_RECENT': {
      const pages = await getRecentPages(message.payload.limit, message.payload.offset);
      return { type: 'RECENT_DATA', pages };
    }

    case 'DELETE_PAGE': {
      await deletePage(message.payload.id);
      graphCache = null;
      return { type: 'DELETE_OK' };
    }

    case 'TOUCH_PAGE': {
      await touchPage(message.payload.id);
      return { type: 'TOUCH_OK' };
    }

    case 'TOGGLE_PIN': {
      const pinned = await togglePin(message.payload.id);
      return { type: 'PIN_UPDATED', id: message.payload.id, pinned };
    }

    case 'PURGE_OLD_PAGES': {
      const days = message.payload?.retentionDays ?? 90;
      const deletedCount = await purgeOldPages(days);
      if (deletedCount > 0) graphCache = null;
      return { type: 'PURGE_OK', deletedCount };
    }

    case 'CREATE_CARD': {
      const payload = { ...message.payload };
      if (!payload.content.trim()) {
        return { type: 'ERROR', message: 'Le contenu de la carte est vide.' };
      }
      // Associe automatiquement la page en base si l'URL correspond
      if (!payload.pageId && payload.pageUrl) {
        const existing = await getPageByUrl(normalizeUrl(payload.pageUrl));
        if (existing) payload.pageId = existing.id;
      }
      const card = await createCard(payload);
      return { type: 'CARD_DATA', card };
    }

    case 'GET_CARDS': {
      const [cards, dueCount] = await Promise.all([
        getCards(message.payload?.filter ?? 'all'),
        countDueCards(),
      ]);
      return { type: 'CARDS_DATA', cards, dueCount };
    }

    case 'UPDATE_CARD': {
      const card = await updateCard(message.payload.id, {
        content: message.payload.content,
        note: message.payload.note,
      });
      if (!card) return { type: 'ERROR', message: 'Carte introuvable.' };
      return { type: 'CARD_DATA', card };
    }

    case 'REVIEW_CARD': {
      const card = await reviewCard(message.payload.id, message.payload.rating);
      if (!card) return { type: 'ERROR', message: 'Carte introuvable.' };
      return { type: 'CARD_DATA', card };
    }

    case 'DELETE_CARD': {
      await deleteCard(message.payload.id);
      return { type: 'CARD_DELETED' };
    }

    default:
      return { type: 'ERROR', message: `Message non supporté par le moteur : ${(message as ExtensionMessage).type}` };
  }
}

async function handleCapture(
  page: Extract<ExtensionMessage, { type: 'CAPTURE_PAGE' }>['payload'],
): Promise<ExtensionResponse> {
  const normalizedPage = {
    ...page,
    url: normalizeUrl(page.url),
  };

  const contentHash = await computeContentHash(normalizedPage.textContent);

  // Déduplication par URL + hash : évite de recalculer l'embedding si le contenu est inchangé
  const existingByUrl = await getPageByUrl(normalizedPage.url);
  if (existingByUrl && existingByUrl.contentHash === contentHash) {
    await touchPage(existingByUrl.id);
    return {
      type: 'CAPTURE_OK',
      title: existingByUrl.title,
      summary: existingByUrl.summary ?? null,
      skippedEmbedding: true,
    };
  }

  // Déduplication miroir : même contenu exact déjà indexé sous une autre URL
  if (!existingByUrl) {
    const existingByHash = await getPageByContentHash(contentHash);
    if (existingByHash) {
      await touchPage(existingByHash.id);
      return {
        type: 'CAPTURE_OK',
        title: existingByHash.title,
        summary: existingByHash.summary ?? null,
        skippedEmbedding: true,
      };
    }
  }

  const stored = await savePage(normalizedPage, contentHash);
  const { embedding, keywords, summary } = await indexPage(stored);
  graphCache = null;

  let suggestions: SearchResult[] | undefined;
  if (embedding) {
    const similar = await findSimilarPages(embedding, 4);
    const filtered = similar
      .filter((s) => s.url !== normalizedPage.url && s.similarity > 0.65)
      .slice(0, 3);

    const currentTermSet = new Set(keywords.map((k) => k.term));

    suggestions = await Promise.all(
      filtered.map(async (s) => {
        const candidateKeywords = Array.isArray(s.keywords) ? s.keywords : [];
        const commonKeywords = candidateKeywords
          .map((k) => k.term)
          .filter((term) => currentTermSet.has(term))
          .slice(0, 4);

        const candidateText = s.summary || s.excerpt || '';
        const closestSentence = candidateText
          ? await findClosestSentence(embedding, candidateText).catch(() => null)
          : null;

        return {
          id: s.id,
          url: s.url,
          title: s.title,
          excerpt: s.excerpt ?? '',
          summary: s.summary ?? null,
          siteName: s.site_name ?? null,
          capturedAt: s.captured_at,
          score: s.similarity,
          vectorScore: s.similarity,
          commonKeywords,
          closestSentence,
        };
      }),
    );
  }

  return { type: 'CAPTURE_OK', title: stored.title, summary: summary || null, suggestions };
}
