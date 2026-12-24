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
import {
  computeNextReminderTime,
  isWithinReminderWindows,
} from '../core/remember/scheduler';
import {
  addDomainToBlacklist,
  getSettings,
  onSettingsChanged,
} from '../storage/settingsStorage';
import {
  bindNotificationToCard,
  consumeNotificationBinding,
  getReminderState,
  updateReminderState,
} from '../storage/reminderStateStorage';
import type { RememberCard } from '../storage/cardsRepository';

const MENU_CAPTURE_PAGE = 'sb-capture-page';
const MENU_BLACKLIST_DOMAIN = 'sb-blacklist-domain';
const MENU_REMEMBER_SELECTION = 'sb-remember-selection';
const ALARM_RETENTION_PURGE = 'sb-retention-purge';
const ALARM_REMEMBER_REMINDER = 'sb-remember-reminder';
const ALARM_CLOUD_SYNC = 'sb-cloud-sync';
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

    browser.alarms.create(ALARM_CLOUD_SYNC, {
      periodInMinutes: 30,
    });

    scheduleNextReminderAlarm().catch((err) =>
      console.error('[Second Brain] Erreur planification rappel :', err),
    );
  });

  // Re-planifie le rappel et l'alarme de sync au démarrage du navigateur
  browser.runtime.onStartup.addListener(() => {
    browser.alarms.create(ALARM_CLOUD_SYNC, { periodInMinutes: 30 });
    scheduleNextReminderAlarm().catch((err) =>
      console.error('[Second Brain] Erreur planification rappel au démarrage :', err),
    );
    forwardToOffscreen({ type: 'SYNC_CARDS' }).catch(() => {});
  });

  // Re-planifie dès que les réglages de rappel changent dans les options (et pousse vers Supabase)
  onSettingsChanged(() => {
    scheduleNextReminderAlarm(true).catch((err) =>
      console.error('[Second Brain] Erreur re-planification rappel :', err),
    );
    forwardToOffscreen({ type: 'SYNC_CARDS' }).catch(() => {});
  });

  // Alarmes : purge quotidienne + rappels Remember pseudo-aléatoires + sync cloud périodique
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM_RETENTION_PURGE) {
      getSettings().then((settings) => {
        if (settings.retentionDays > 0) {
          forwardToOffscreen({
            type: 'PURGE_OLD_PAGES',
            payload: { retentionDays: settings.retentionDays },
          }).catch((err) => console.error('[Second Brain] Erreur purge auto :', err));
        }
      });
      return;
    }

    if (alarm.name === ALARM_CLOUD_SYNC) {
      forwardToOffscreen({ type: 'SYNC_CARDS' }).catch(() => {});
      return;
    }

    if (alarm.name === ALARM_REMEMBER_REMINDER) {
      handleReminderAlarm().catch((err) =>
        console.error('[Second Brain] Erreur rappel Remember :', err),
      );
    }
  });

  // Clic sur les boutons de notification système (« Je savais » / « J’avais oublié »)
  browser.notifications.onButtonClicked.addListener((notificationId, buttonIndex) => {
    handleNotificationButton(notificationId, buttonIndex).catch((err) =>
      console.error('[Second Brain] Erreur action notification :', err),
    );
  });

  // Clic sur le corps de la notification → ouvre la source ou un nouvel onglet Remember
  browser.notifications.onClicked.addListener((notificationId) => {
    handleNotificationClick(notificationId).catch((err) =>
      console.error('[Second Brain] Erreur clic notification :', err),
    );
  });

  browser.notifications.onClosed.addListener((notificationId) => {
    consumeNotificationBinding(notificationId).catch(() => {});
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
        handleCaptureFromTab(msg.payload, sender.tab?.id, Boolean(msg.force))
          .then(sendResponse)
          .catch((err) => sendResponse({ type: 'ERROR', message: (err as Error).message }));
        return true;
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
      if (msg.type === 'GET_REMINDER_STATUS') {
        handleGetReminderStatus().then(sendResponse);
        return true;
      }
      if (msg.type === 'TRIGGER_TEST_REMINDER') {
        handleTriggerTestReminder().then(sendResponse);
        return true;
      }
      if (msg.type === 'GET_REMINDER_SETTINGS_INTERNAL') {
        getSettings()
          .then((s) => sendResponse({ type: 'REMINDER_SETTINGS_DATA', reminders: s.reminders }))
          .catch((err) => sendResponse({ type: 'ERROR', message: (err as Error).message }));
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
  force = false,
): Promise<ExtensionResponse> {
  try {
    const res = await forwardToOffscreen({ type: 'CAPTURE_PAGE', payload: page, force });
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

    const captureRes = await handleCaptureFromTab(res.page, tabId, true);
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

// ── Rappels Remember (V3 — alarmes pseudo-aléatoires & notifications) ─────

async function scheduleNextReminderAlarm(forceReschedule = false): Promise<number | null> {
  const [settings, state, existingAlarm] = await Promise.all([
    getSettings(),
    getReminderState(),
    browser.alarms.get(ALARM_REMEMBER_REMINDER),
  ]);

  const rem = settings.reminders;
  if (!rem.enabled || !rem.notificationsEnabled || rem.maxPerDay <= 0 || rem.windows.length === 0) {
    await browser.alarms.clear(ALARM_REMEMBER_REMINDER);
    await updateReminderState({ nextScheduledAt: null });
    return null;
  }

  // Conserve l'alarme existante si elle est encore dans le futur et pas de changement de réglages
  if (!forceReschedule && existingAlarm && existingAlarm.scheduledTime > Date.now() + 15_000) {
    if (state.nextScheduledAt !== existingAlarm.scheduledTime) {
      await updateReminderState({ nextScheduledAt: existingAlarm.scheduledTime });
    }
    return existingAlarm.scheduledTime;
  }

  const nextAt = computeNextReminderTime(Date.now(), rem, state.sentCount, state.lastSentAt);
  if (!nextAt) {
    await browser.alarms.clear(ALARM_REMEMBER_REMINDER);
    await updateReminderState({ nextScheduledAt: null });
    return null;
  }

  await browser.alarms.create(ALARM_REMEMBER_REMINDER, { when: nextAt });
  await updateReminderState({ nextScheduledAt: nextAt });
  return nextAt;
}

async function handleReminderAlarm(): Promise<void> {
  const now = Date.now();
  const [settings, state] = await Promise.all([getSettings(), getReminderState(now)]);
  const rem = settings.reminders;

  if (
    rem.enabled &&
    rem.notificationsEnabled &&
    state.sentCount < rem.maxPerDay &&
    isWithinReminderWindows(now, rem.windows)
  ) {
    const dueRes = await forwardToOffscreen({
      type: 'GET_DUE_CARD',
      payload: { excludeId: state.lastCardId, fallbackAny: false },
    });

    if (dueRes.type === 'DUE_CARD_DATA' && dueRes.card) {
      await showCardNotification(dueRes.card, dueRes.dueCount);
      await updateReminderState(
        {
          sentCount: state.sentCount + 1,
          lastSentAt: now,
          lastCardId: dueRes.card.id,
        },
        now,
      );
    }
  }

  // Toujours planifier le prochain créneau pseudo-aléatoire
  await scheduleNextReminderAlarm(true);
}

async function showCardNotification(
  card: RememberCard,
  dueCount: number,
  isTest = false,
): Promise<string> {
  const notifId = `sb-remember-${card.id}-${Date.now()}`;
  const contentPreview = card.content.replace(/\s+/g, ' ').trim();
  const message =
    contentPreview.length > 200 ? `${contentPreview.slice(0, 197)}…` : contentPreview;

  const sourceHint = card.pageTitle
    ? card.pageTitle.slice(0, 48)
    : dueCount > 1
      ? `${dueCount} cartes à réviser`
      : 'Second Brain • Remember';

  await bindNotificationToCard(notifId, {
    cardId: card.id,
    pageUrl: card.pageUrl ?? null,
  });

  await browser.notifications.create(notifId, {
    type: 'basic',
    iconUrl: browser.runtime.getURL('icon/128.png' as any),
    title: isTest ? '✦ Remember (test)' : '✦ Remember — À réviser',
    message,
    contextMessage: sourceHint,
    buttons: [
      { title: '✓ Je savais' },
      { title: '↺ J’avais oublié' },
    ],
  });

  return notifId;
}

async function handleNotificationButton(notificationId: string, buttonIndex: number): Promise<void> {
  const binding = await consumeNotificationBinding(notificationId);
  await browser.notifications.clear(notificationId);
  if (!binding) return;

  const rating = buttonIndex === 0 ? 'good' : 'forgot';
  await forwardToOffscreen({
    type: 'REVIEW_CARD',
    payload: { id: binding.cardId, rating },
  });
}

async function handleNotificationClick(notificationId: string): Promise<void> {
  const binding = await consumeNotificationBinding(notificationId);
  await browser.notifications.clear(notificationId);
  if (!binding) return;

  if (binding.pageUrl) {
    await browser.tabs.create({ url: binding.pageUrl });
  } else {
    await browser.tabs.create({ url: 'chrome://newtab' });
  }
}

async function handleGetReminderStatus(): Promise<ExtensionResponse> {
  try {
    const [settings, state] = await Promise.all([getSettings(), getReminderState()]);
    const scheduledAt = await scheduleNextReminderAlarm(false);
    return {
      type: 'REMINDER_STATUS',
      sentToday: state.sentCount,
      maxPerDay: settings.reminders.maxPerDay,
      nextScheduledAt: scheduledAt,
    };
  } catch (err) {
    return { type: 'ERROR', message: (err as Error).message };
  }
}

async function handleTriggerTestReminder(): Promise<ExtensionResponse> {
  try {
    const dueRes = await forwardToOffscreen({
      type: 'GET_DUE_CARD',
      payload: { fallbackAny: true },
    });

    if (dueRes.type === 'DUE_CARD_DATA' && dueRes.card) {
      await showCardNotification(dueRes.card, Math.max(1, dueRes.dueCount), true);
      return {
        type: 'REMINDER_TEST_OK',
        message: 'Notification envoyée avec une de tes cartes Remember.',
      };
    }

    // Aucune carte encore créée : envoie une notification de démonstration
    await browser.notifications.create(`sb-remember-demo-${Date.now()}`, {
      type: 'basic',
      iconUrl: browser.runtime.getURL('icon/128.png' as any),
      title: '✦ Remember (aperçu)',
      message:
        'Surligne du texte sur une page → clic droit « Retenir ceci » pour créer ta première carte.',
      contextMessage: 'Second Brain • Aucune carte en base',
    });

    return {
      type: 'REMINDER_TEST_OK',
      message: 'Aperçu envoyé (crée une carte Remember pour tester les boutons de révision).',
    };
  } catch (err) {
    return { type: 'ERROR', message: (err as Error).message };
  }
}