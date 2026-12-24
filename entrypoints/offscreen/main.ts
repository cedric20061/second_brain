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
import { buildEmbeddingText, generateEmbedding } from '../../core/indexing/embeddings';
import { extractKeywords, type Keyword } from '../../core/indexing/keywords';
import { findClosestSentence } from '../../core/indexing/summarize';
import { hybridSearch } from '../../core/search/hybridSearch';
import { findSimilarPages, hasAnyEmbeddings } from '../../storage/embeddingsRepository';
import { runClustering } from '../../core/graph/clustering';
import { buildKnowledgeGraph } from '../../core/graph/buildGraph';
import { getStats } from '../../storage/statsRepository';
import {
  createCard,
  getCards,
  getNextDueCard,
  countDueCards,
  updateCard,
  reviewCard,
  deleteCard,
} from '../../storage/cardsRepository';
import {
  getSyncStatus,
  isCloudConnected,
  signInCloud,
  signOutCloud,
  signUpCloud,
  syncCardsNow,
} from '../../storage/supabaseSync';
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
      return handleCapture(message.payload, Boolean(message.force));

    case 'FIND_SUGGESTIONS':
      return handleFindSuggestions(message.payload);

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
      triggerBackgroundSync();
      return { type: 'CARD_DATA', card };
    }

    case 'GET_CARDS': {
      const [cards, dueCount] = await Promise.all([
        getCards(message.payload?.filter ?? 'all'),
        countDueCards(),
      ]);
      return { type: 'CARDS_DATA', cards, dueCount };
    }

    case 'GET_DUE_CARD': {
      const [card, dueCount] = await Promise.all([
        getNextDueCard(message.payload?.excludeId ?? null, Boolean(message.payload?.fallbackAny)),
        countDueCards(),
      ]);
      return { type: 'DUE_CARD_DATA', card, dueCount };
    }

    case 'UPDATE_CARD': {
      const card = await updateCard(message.payload.id, {
        content: message.payload.content,
        note: message.payload.note,
      });
      if (!card) return { type: 'ERROR', message: 'Carte introuvable.' };
      triggerBackgroundSync();
      return { type: 'CARD_DATA', card };
    }

    case 'REVIEW_CARD': {
      const card = await reviewCard(message.payload.id, message.payload.rating);
      if (!card) return { type: 'ERROR', message: 'Carte introuvable.' };
      triggerBackgroundSync();
      return { type: 'CARD_DATA', card };
    }

    case 'DELETE_CARD': {
      const connected = await isCloudConnected();
      await deleteCard(message.payload.id, connected);
      if (connected) triggerBackgroundSync();
      return { type: 'CARD_DELETED' };
    }

    case 'GET_SYNC_STATUS': {
      const status = await getSyncStatus();
      return { type: 'SYNC_STATUS_DATA', status };
    }

    case 'AUTH_SIGN_IN': {
      const { status, notice } = await signInCloud(
        message.payload.email,
        message.payload.password,
      );
      return { type: 'SYNC_STATUS_DATA', status, notice };
    }

    case 'AUTH_SIGN_UP': {
      const { status, notice } = await signUpCloud(
        message.payload.email,
        message.payload.password,
      );
      return { type: 'SYNC_STATUS_DATA', status, notice };
    }

    case 'AUTH_SIGN_OUT': {
      const status = await signOutCloud();
      return { type: 'SYNC_STATUS_DATA', status, notice: 'Déconnecté.' };
    }

    case 'SYNC_CARDS': {
      const status = await syncCardsNow();
      return { type: 'SYNC_STATUS_DATA', status };
    }

    default:
      return { type: 'ERROR', message: `Message non supporté par le moteur : ${(message as ExtensionMessage).type}` };
  }
}

function triggerBackgroundSync(): void {
  syncCardsNow().catch((err) =>
    console.warn('[Second Brain] Sync arrière-plan ignorée :', err),
  );
}

const SUGGESTION_PURE_VECTOR_THRESHOLD = 0.55;
const SUGGESTION_TITLE_BOOST_THRESHOLD = 0.48;
const SUGGESTION_KEYWORD_BOOST_THRESHOLD = 0.45;

async function handleFindSuggestions(
  preview: Extract<ExtensionMessage, { type: 'FIND_SUGGESTIONS' }>['payload'],
): Promise<ExtensionResponse> {
  // Évite de charger le modèle ML tant que la mémoire est vide
  if (!(await hasAnyEmbeddings())) {
    return { type: 'SUGGESTIONS_DATA', results: [] };
  }

  const normalizedUrl = normalizeUrl(preview.url);
  const embeddingText = buildEmbeddingText(preview.title, preview.text);
  const embedding = await generateEmbedding(embeddingText);
  const keywords = extractKeywords(`${preview.title} ${preview.text}`);
  const results = await buildSuggestionsForEmbedding(normalizedUrl, embedding, keywords);

  return { type: 'SUGGESTIONS_DATA', results };
}

async function handleCapture(
  page: Extract<ExtensionMessage, { type: 'CAPTURE_PAGE' }>['payload'],
  force = false,
): Promise<ExtensionResponse> {
  const normalizedPage = {
    ...page,
    url: normalizeUrl(page.url),
  };

  const contentHash = await computeContentHash(normalizedPage.textContent);

  // Déduplication par URL + hash : évite de recalculer l'embedding si le contenu est inchangé
  // (contournée en capture manuelle forcée pour permettre de régénérer résumé et embedding)
  const existingByUrl = await getPageByUrl(normalizedPage.url);
  if (!force && existingByUrl && existingByUrl.contentHash === contentHash) {
    await touchPage(existingByUrl.id);
    return {
      type: 'CAPTURE_OK',
      title: existingByUrl.title,
      summary: existingByUrl.summary ?? null,
      skippedEmbedding: true,
    };
  }

  // Déduplication miroir : même contenu exact déjà indexé sous une autre URL
  if (!force && !existingByUrl) {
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
    suggestions = await buildSuggestionsForEmbedding(normalizedPage.url, embedding, keywords);
  }

  return { type: 'CAPTURE_OK', title: stored.title, summary: summary || null, suggestions };
}

async function buildSuggestionsForEmbedding(
  currentNormalizedUrl: string,
  embedding: number[],
  currentKeywords: Keyword[],
): Promise<SearchResult[]> {
  const similar = await findSimilarPages(embedding, 10);
  const currentTermSet = new Set(currentKeywords.map((k) => k.term));

  const matched = similar
    .filter((s) => normalizeUrl(s.url) !== currentNormalizedUrl)
    .map((s) => {
      const candidateKeywords = Array.isArray(s.keywords) ? s.keywords : [];
      const candidateTitleTerms = new Set(extractKeywords(s.title, 8).map((k) => k.term));
      const commonKeywords = candidateKeywords
        .map((k) => k.term)
        .filter((term) => currentTermSet.has(term));

      // Ajoute aussi les mots-clés du titre partagés s'ils ne figurent pas déjà dans commonKeywords
      for (const term of candidateTitleTerms) {
        if (currentTermSet.has(term) && !commonKeywords.includes(term)) {
          commonKeywords.unshift(term);
        }
      }

      const titleOverlapCount = [...candidateTitleTerms].filter((t) => currentTermSet.has(t)).length;
      const sim = Number(s.similarity);
      const passes =
        sim >= SUGGESTION_PURE_VECTOR_THRESHOLD ||
        (sim >= SUGGESTION_TITLE_BOOST_THRESHOLD && titleOverlapCount >= 1) ||
        (sim >= SUGGESTION_KEYWORD_BOOST_THRESHOLD && commonKeywords.length >= 2);

      return { s, sim, commonKeywords: commonKeywords.slice(0, 4), passes };
    })
    .filter((entry) => entry.passes)
    .sort((a, b) => b.sim - a.sim)
    .slice(0, 3);

  return Promise.all(
    matched.map(async ({ s, sim, commonKeywords }) => {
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
        score: sim,
        vectorScore: sim,
        commonKeywords,
        closestSentence,
      };
    }),
  );
}
