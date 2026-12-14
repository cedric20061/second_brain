// entrypoints/background.ts
// Service Worker MV3 ultra-léger : routeur, menus contextuels, raccourcis, alarmes et cycle de vie Offscreen.
import type {
  ExtensionMessage,
  ExtensionResponse,
  ForceCaptureResponse,
  OffscreenMessage,
  TabMessage,
} from '../messaging/messageTypes';
import { extractDomain, isDomainBlacklisted } from '../core/extraction/urlFilter';
import { addDomainToBlacklist, getSettings } from '../storage/settingsStorage';

const MENU_CAPTURE_PAGE = 'sb-capture-page';
const MENU_BLACKLIST_DOMAIN = 'sb-blacklist-domain';
const MENU_REMEMBER_SELECTION = 'sb-remember-selection';
const ALARM_RETENTION_PURGE = 'sb-retention-purge';
const OFFSCREEN_PATH = 'offscreen.html';

let creatingOffscreen: Promise<void> | null = null;

export default defineBackground(() => {
  // Menus contextuels + alarme quotidienne de rétention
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
      browser.contextMenus.create({
        id: MENU_REMEMBER_SELECTION,
        title: 'Retenir ceci (Remember)',
        contexts: ['selection'],
      });
    });

    browser.alarms.create(ALARM_RETENTION_PURGE, {
      periodInMinutes: 60 * 24,
    });
  });

  // Purge périodique des anciennes pages non épinglées
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== ALARM_RETENTION_PURGE) return;
    getSettings().then((settings) => {
      if (settings.retentionDays > 0) {
        forwardToOffscreen({
          type: 'PURGE_OLD_PAGES',
          payload: { retentionDays: settings.retentionDays },
        }).catch((err) => console.error('[Second Brain] Erreur purge auto :', err));
      }
    });
  });

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab?.id) return;

    if (info.menuItemId === MENU_CAPTURE_PAGE) {
      triggerManualCapture(tab.id, true);
    } else if (info.menuItemId === MENU_REMEMBER_SELECTION) {
      const selection = info.selectionText?.trim();
      if (!selection) return;
      forwardToOffscreen({
        type: 'CREATE_CARD',
        payload: {
          content: selection,
          source: 'highlight',
          pageTitle: tab.title ?? null,
          pageUrl: tab.url ?? null,
        },
      }).then((res) => {
        if (res.type === 'CARD_DATA') {
          sendTabMessage(tab.id!, {
            type: 'SHOW_TOAST',
            message: 'Carte ajoutée à Remember',
            variant: 'success',
          });
        } else if (res.type === 'ERROR') {
          sendTabMessage(tab.id!, {
            type: 'SHOW_TOAST',
            message: res.message,
            variant: 'error',
          });
        }
      });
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
    (message: unknown, sender, sendResponse: (r: ExtensionResponse) => void) => {
      const msg = message as (ExtensionMessage & { target?: string }) | null;
      // Ignore les messages destinés au document Offscreen
      if (!msg || msg.target === 'offscreen' || !msg.type) {
        return false;
      }

      if (msg.type === 'CAPTURE_PAGE') {
        handleCaptureFromTab(msg.payload, sender.tab?.id);
        return false;
      }
      if (msg.type === 'MANUAL_CAPTURE_TAB') {
        handleManualCaptureMessage(msg.payload?.tabId).then(sendResponse);
        return true;
      }
      if (msg.type === 'CHECK_PAGE_STATUS') {
        handleCheckPageStatus(msg.payload.url).then(sendResponse);
        return true;
      }
      if (msg.type === 'PURGE_OLD_PAGES') {
        handlePurgeOldPages(msg.payload?.retentionDays).then(sendResponse);
        return true;
      }

      // Tous les autres messages métier (SEARCH, BUILD_GRAPH, GET_STATS, GET_RECENT, DELETE_PAGE, TOUCH_PAGE, TOGGLE_PIN)
      forwardToOffscreen(msg)
        .then(sendResponse)
        .catch((err) => sendResponse({ type: 'ERROR', message: (err as Error).message }));
      return true;
    },
  );
});

async function ensureOffscreenDocument(): Promise<void> {
  const offscreenUrl = browser.runtime.getURL(OFFSCREEN_PATH as any);

  if (typeof chrome !== 'undefined' && chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType],
      documentUrls: [offscreenUrl],
    });
    if (contexts.length > 0) return;
  }

  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }

  creatingOffscreen = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      reasons: [chrome.offscreen.Reason.WORKERS],
      justification: 'Héberger PGlite (WASM) et Transformers.js hors du Service Worker MV3',
    })
    .finally(() => {
      creatingOffscreen = null;
    });

  await creatingOffscreen;
}

async function forwardToOffscreen(message: ExtensionMessage): Promise<ExtensionResponse> {
  await ensureOffscreenDocument();
  const offscreenMsg: OffscreenMessage = { ...message, target: 'offscreen' };
  const response = (await browser.runtime.sendMessage(offscreenMsg)) as ExtensionResponse | undefined;
  return response ?? { type: 'ERROR', message: 'Aucune réponse du moteur offscreen.' };
}

async function sendTabMessage(tabId: number, message: TabMessage): Promise<unknown> {
  try {
    return await browser.tabs.sendMessage(tabId, message);
  } catch {
    return null;
  }
}

async function handleCaptureFromTab(
  page: Extract<ExtensionMessage, { type: 'CAPTURE_PAGE' }>['payload'],
  tabId?: number,
): Promise<ExtensionResponse> {
  try {
    const res = await forwardToOffscreen({ type: 'CAPTURE_PAGE', payload: page });
    if (tabId && res.type === 'CAPTURE_OK' && res.suggestions && res.suggestions.length > 0) {
      sendTabMessage(tabId, { type: 'SHOW_SUGGESTIONS', results: res.suggestions });
    }
    return res;
  } catch (err) {
    console.error('[Second Brain] Erreur capture :', err);
    return { type: 'ERROR', message: (err as Error).message };
  }
}

async function triggerManualCapture(tabId: number, showToast: boolean): Promise<ExtensionResponse> {
  try {
    const res = (await sendTabMessage(tabId, { type: 'FORCE_CAPTURE' })) as ForceCaptureResponse | null;
    if (!res) {
      return {
        type: 'ERROR',
        message: 'Impossible de capturer cette page (recharger l’onglet ou page système).',
      };
    }
    if (!res.ok) {
      if (showToast) {
        await sendTabMessage(tabId, { type: 'SHOW_TOAST', message: res.reason, variant: 'error' });
      }
      return { type: 'ERROR', message: res.reason };
    }

    const captureRes = await handleCaptureFromTab(res.page, tabId);
    if (captureRes.type === 'CAPTURE_OK' && showToast) {
      await sendTabMessage(tabId, {
        type: 'SHOW_TOAST',
        message: `Page mémorisée : ${res.page.title.slice(0, 48)}`,
        variant: 'success',
      });
    }
    return captureRes;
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
    const [settings, offscreenRes] = await Promise.all([
      getSettings(),
      forwardToOffscreen({ type: 'CHECK_PAGE_STATUS', payload: { url } }),
    ]);

    const captured = offscreenRes.type === 'PAGE_STATUS' ? offscreenRes.captured : false;
    const summary = offscreenRes.type === 'PAGE_STATUS' ? (offscreenRes.summary ?? null) : null;
    return {
      type: 'PAGE_STATUS',
      captured,
      domain: extractDomain(url),
      blacklisted: isDomainBlacklisted(url, settings.blacklist),
      summary,
    };
  } catch (err) {
    return { type: 'ERROR', message: (err as Error).message };
  }
}

async function handlePurgeOldPages(explicitDays?: number): Promise<ExtensionResponse> {
  try {
    const days = explicitDays ?? (await getSettings()).retentionDays;
    return await forwardToOffscreen({
      type: 'PURGE_OLD_PAGES',
      payload: { retentionDays: days },
    });
  } catch (err) {
    return { type: 'ERROR', message: (err as Error).message };
  }
}