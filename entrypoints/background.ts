// entrypoints/background.ts
import type {
  ExtensionMessage,
  ExtensionResponse,
  ForceCaptureResponse,
  TabMessage,
} from '../messaging/messageTypes';
import {
  savePage,
  getPageByUrl,
  getRecentPages,
  deletePage,
} from '../storage/pagesRepository';
import { indexPage } from '../core/indexing/indexPage';
import { hybridSearch } from '../core/search/hybridSearch';
import { findSimilarPages } from '../storage/embeddingsRepository';
import { runClustering } from '../core/graph/clustering';
import { buildKnowledgeGraph } from '../core/graph/buildGraph';
import { getStats } from '../storage/statsRepository';
import { extractDomain, isDomainBlacklisted } from '../core/extraction/urlFilter';
import { addDomainToBlacklist, getSettings } from '../storage/settingsStorage';

let graphCache: { data: Awaited<ReturnType<typeof buildKnowledgeGraph>>; at: number } | null = null;
const GRAPH_TTL = 10 * 60 * 1000;

const MENU_CAPTURE_PAGE = 'sb-capture-page';
const MENU_BLACKLIST_DOMAIN = 'sb-blacklist-domain';

export default defineBackground(() => {
  // Menus contextuels (clic droit sur une page)
  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.removeAll().then(() => {
      browser.contextMenus.create({
        id: MENU_CAPTURE_PAGE,
        title: 'Mémoriser cette page',
        contexts: ['page'],
      });
      browser.contextMenus.create({
        id: MENU_BLACKLIST_DOMAIN,
        title: 'Ne plus capturer ce site',
        contexts: ['page'],
      });
    });
  });

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab?.id) return;

    if (info.menuItemId === MENU_CAPTURE_PAGE) {
      triggerManualCapture(tab.id, true);
    } else if (info.menuItemId === MENU_BLACKLIST_DOMAIN && tab.url) {
      const domain = extractDomain(tab.url);
      if (domain) {
        addDomainToBlacklist(domain).then(() => {
          sendTabMessage(tab.id!, {
            type: 'SHOW_TOAST',
            message: `Site exclu : ${domain}`,
            variant: 'info',
          });
        });
      }
    }
  });

  // Raccourci clavier global (Alt+Shift+S par défaut)
  browser.commands.onCommand.addListener((command) => {
    if (command !== 'capture-current-page') return;
    browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      if (tab?.id) triggerManualCapture(tab.id, true);
    });
  });

  browser.runtime.onMessage.addListener(
    (message: ExtensionMessage, sender, sendResponse: (r: ExtensionResponse) => void) => {

      if (message.type === 'CAPTURE_PAGE') {
        handleCapture(message.payload, sender.tab?.id);
        return false;
      }
      if (message.type === 'MANUAL_CAPTURE_TAB') {
        handleManualCaptureMessage(message.payload?.tabId).then(sendResponse);
        return true;
      }
      if (message.type === 'CHECK_PAGE_STATUS') {
        handleCheckPageStatus(message.payload.url).then(sendResponse);
        return true;
      }
      if (message.type === 'SEARCH') {
        handleSearch(message.payload).then(sendResponse);
        return true;
      }
      if (message.type === 'BUILD_GRAPH') {
        handleBuildGraph(message.payload?.limit).then(sendResponse);
        return true;
      }
      if (message.type === 'GET_STATS') {
        getStats()
          .then((stats) => sendResponse({ type: 'STATS_DATA', stats }))
          .catch((err) => sendResponse({ type: 'ERROR', message: err.message }));
        return true;
      }
      if (message.type === 'GET_RECENT') {
        const { limit, offset } = message.payload;
        getRecentPages(limit, offset)
          .then((pages) => sendResponse({ type: 'RECENT_DATA', pages }))
          .catch((err) => sendResponse({ type: 'ERROR', message: err.message }));
        return true;
      }
      if (message.type === 'DELETE_PAGE') {
        handleDeletePage(message.payload.id).then(sendResponse);
        return true;
      }
    }
  );
});

async function sendTabMessage(tabId: number, message: TabMessage): Promise<unknown> {
  try {
    return await browser.tabs.sendMessage(tabId, message);
  } catch {
    return null;
  }
}

async function triggerManualCapture(tabId: number, showToast: boolean): Promise<ExtensionResponse> {
  try {
    const res = (await sendTabMessage(tabId, { type: 'FORCE_CAPTURE' })) as ForceCaptureResponse | null;
    if (!res) {
      const message = 'Impossible de capturer cette page (recharger l’onglet ou page système).';
      return { type: 'ERROR', message };
    }
    if (!res.ok) {
      if (showToast) {
        await sendTabMessage(tabId, { type: 'SHOW_TOAST', message: res.reason, variant: 'error' });
      }
      return { type: 'ERROR', message: res.reason };
    }

    await handleCapture(res.page, tabId);
    if (showToast) {
      await sendTabMessage(tabId, {
        type: 'SHOW_TOAST',
        message: `Page mémorisée : ${res.page.title.slice(0, 48)}`,
        variant: 'success',
      });
    }
    return { type: 'CAPTURE_OK', title: res.page.title };
  } catch (err) {
    return { type: 'ERROR', message: (err as Error).message };
  }
}

async function handleManualCaptureMessage(tabId?: number): Promise<ExtensionResponse> {
  let targetTabId = tabId;
  if (!targetTabId) {
    const [active] = await browser.tabs.query({ active: true, currentWindow: true });
    targetTabId = active?.id;
  }
  if (!targetTabId) {
    return { type: 'ERROR', message: 'Aucun onglet actif trouvé.' };
  }
  return triggerManualCapture(targetTabId, false);
}

async function handleCheckPageStatus(url: string): Promise<ExtensionResponse> {
  try {
    const [existing, settings] = await Promise.all([getPageByUrl(url), getSettings()]);
    return {
      type: 'PAGE_STATUS',
      captured: Boolean(existing),
      domain: extractDomain(url),
      blacklisted: isDomainBlacklisted(url, settings.blacklist),
    };
  } catch (err) {
    return { type: 'ERROR', message: (err as Error).message };
  }
}

async function handleCapture(
  page: Extract<ExtensionMessage, { type: 'CAPTURE_PAGE' }>['payload'],
  tabId?: number,
) {
  try {
    const stored = await savePage(page);
    const embedding = await indexPage(stored);  // récupère l'embedding généré
    graphCache = null;

    // Suggestions : on réutilise l'embedding qu'on vient de calculer
    if (tabId && embedding) {
      const similar = await findSimilarPages(embedding, 4);
      const suggestions = similar
        .filter((s) => s.url !== page.url && s.similarity > 0.65)
        .slice(0, 3)
        .map((s) => ({
          id: s.id,
          url: s.url,
          title: s.title,
          excerpt: s.excerpt ?? '',
          siteName: s.site_name ?? null,
          capturedAt: s.captured_at,
          score: s.similarity,
          vectorScore: s.similarity,
        }));

      if (suggestions.length > 0) {
        sendTabMessage(tabId, { type: 'SHOW_SUGGESTIONS', results: suggestions });
      }
    }
  } catch (err) {
    console.error('[Second Brain] Erreur capture :', err);
  }
}

async function handleSearch(p: { query: string; limit?: number }): Promise<ExtensionResponse> {
  try {
    const results = await hybridSearch(p.query, p.limit ?? 15);
    return { type: 'SEARCH_RESULTS', results };
  } catch (err) {
    return { type: 'ERROR', message: (err as Error).message };
  }
}

async function handleBuildGraph(limit = 300): Promise<ExtensionResponse> {
  try {
    if (graphCache && Date.now() - graphCache.at < GRAPH_TTL) {
      return { type: 'GRAPH_DATA', graph: graphCache.data };
    }
    await runClustering(limit);
    const graph = await buildKnowledgeGraph(limit);
    graphCache = { data: graph, at: Date.now() };
    return { type: 'GRAPH_DATA', graph };
  } catch (err) {
    return { type: 'ERROR', message: (err as Error).message };
  }
}

async function handleDeletePage(id: number): Promise<ExtensionResponse> {
  try {
    await deletePage(id);
    graphCache = null;
    return { type: 'DELETE_OK' };
  } catch (err) {
    return { type: 'ERROR', message: (err as Error).message };
  }
}