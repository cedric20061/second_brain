// entrypoints/content.ts
import { extractContent } from '../core/extraction/extractContent';
import { shouldSkipUrl } from '../core/extraction/urlFilter';
import { DEFAULT_SETTINGS, type CaptureSettings } from '../core/settings';
import { getSettings, onSettingsChanged } from '../storage/settingsStorage';
import { sendMessage } from '../messaging/messageTypes';
import type { ForceCaptureResponse, TabMessage } from '../messaging/messageTypes';
import type { SearchResult } from '../core/types';

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  main() {
    let settings: CaptureSettings = DEFAULT_SETTINGS;
    let currentUrl = location.href;
    let visibleSeconds = 0;
    let maxScrollPercent = 0;
    let captured = false;

    const resetForNewUrl = () => {
      currentUrl = location.href;
      visibleSeconds = 0;
      maxScrollPercent = computeScrollPercent();
      captured = false;
    };

    const tryAutoCapture = () => {
      if (captured) return;
      if (settings.captureMode === 'manual') return;
      if (shouldSkipUrl(location.href, settings).skip) return;

      maxScrollPercent = Math.max(maxScrollPercent, computeScrollPercent());
      if (
        visibleSeconds < settings.minReadTimeSeconds ||
        maxScrollPercent < settings.minScrollPercent
      ) {
        return;
      }

      const page = extractContent(document, location.href, {
        force: false,
        minWordCount: settings.minWordCount,
      });
      // Marque la page comme traitée même si elle n'est pas jugée lisible (évite de re-parser chaque seconde)
      captured = true;
      if (!page) return;
      sendMessage({ type: 'CAPTURE_PAGE', payload: page });
    };

    // Charge les réglages puis démarre le suivi d'engagement
    getSettings().then((loaded) => {
      settings = loaded;
      maxScrollPercent = computeScrollPercent();
      tryAutoCapture();
    });

    onSettingsChanged((updated) => {
      settings = updated;
      tryAutoCapture();
    });

    // Compteur de temps visible (1 tick/seconde uniquement quand l'onglet est au premier plan)
    window.setInterval(() => {
      if (location.href !== currentUrl) {
        resetForNewUrl();
      }
      if (captured || document.visibilityState !== 'visible') return;
      visibleSeconds += 1;
      tryAutoCapture();
    }, 1000);

    // Suivi de la profondeur de scroll
    window.addEventListener(
      'scroll',
      () => {
        if (captured) return;
        maxScrollPercent = Math.max(maxScrollPercent, computeScrollPercent());
        tryAutoCapture();
      },
      { passive: true },
    );

    // Vérification finale quand l'utilisateur quitte la page
    window.addEventListener('pagehide', () => {
      tryAutoCapture();
    });

    // Écoute les messages envoyés par le background (suggestions, capture forcée, toast)
    browser.runtime.onMessage.addListener(
      (message: TabMessage, _sender, sendResponse: (res: ForceCaptureResponse) => void) => {
        if (message.type === 'SHOW_SUGGESTIONS' && message.results.length > 0) {
          injectSuggestionWidget(message.results);
          return false;
        }

        if (message.type === 'SHOW_TOAST') {
          injectToast(message.message, message.variant ?? 'info');
          return false;
        }

        if (message.type === 'FORCE_CAPTURE') {
          const page = extractContent(document, location.href, { force: true });
          if (!page) {
            sendResponse({ ok: false, reason: 'Contenu insuffisant sur cette page.' });
          } else {
            captured = true;
            sendResponse({ ok: true, page });
          }
          return false;
        }

        return false;
      },
    );
  },
});

function computeScrollPercent(): number {
  const docEl = document.documentElement;
  const scrollHeight = Math.max(docEl.scrollHeight, document.body?.scrollHeight ?? 0);
  const viewportHeight = window.innerHeight;
  // Si la page tient dans un seul écran (pas de scroll nécessaire), on considère 100 %
  if (scrollHeight <= viewportHeight * 1.1) return 100;
  const viewed = window.scrollY + viewportHeight;
  return Math.min(100, Math.round((viewed / scrollHeight) * 100));
}

// ── Toast de confirmation (capture manuelle / liste noire) ────────────────

function injectToast(message: string, variant: 'success' | 'info' | 'error') {
  document.getElementById('sb-toast-host')?.remove();

  const host = document.createElement('div');
  host.id = 'sb-toast-host';
  host.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483647;';
  document.body.appendChild(host);

  const shadow = host.attachShadow({ mode: 'closed' });
  const accentColor =
    variant === 'success' ? '#3FB950' : variant === 'error' ? '#F85149' : '#7C6AF7';

  const style = document.createElement('style');
  style.textContent = `
    .toast {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background: #161B22;
      color: #E6EDF3;
      border: 1px solid #21262D;
      border-left: 3px solid ${accentColor};
      border-radius: 6px;
      padding: 10px 14px;
      font-size: 12px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.45);
      display: flex;
      align-items: center;
      gap: 8px;
      max-width: 300px;
      animation: fadeIn 0.18s ease;
    }
    .dot { color: ${accentColor}; font-weight: 700; }
    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(6px); }
      to   { opacity: 1; transform: translateY(0); }
    }
  `;

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerHTML = `<span class="dot">◎</span><span>${escapeHtml(message)}</span>`;

  shadow.appendChild(style);
  shadow.appendChild(toast);

  setTimeout(() => host.remove(), 3200);
}

// ── Widget de suggestions ─────────────────────────────────────────────────

function injectSuggestionWidget(results: SearchResult[]) {
  // Évite les doublons si le widget est déjà présent
  if (document.getElementById('sb-widget-host')) return;

  const host = document.createElement('div');
  host.id = 'sb-widget-host';
  host.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483647;';
  document.body.appendChild(host);

  // Shadow DOM : isolation totale vis-à-vis du CSS de la page
  const shadow = host.attachShadow({ mode: 'closed' });

  const css = `
    .widget {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background: #161B22;
      border: 1px solid #21262D;
      border-radius: 8px;
      width: 280px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.5);
      overflow: hidden;
      animation: slideIn 0.2s ease;
    }
    @keyframes slideIn {
      from { opacity:0; transform:translateY(8px); }
      to   { opacity:1; transform:translateY(0); }
    }
    .header {
      display: flex; justify-content: space-between; align-items: center;
      padding: 8px 12px;
      border-bottom: 1px solid #21262D;
    }
    .title { font-size: 11px; color: #7C6AF7; font-weight: 600; }
    .close {
      background:none; border:none; color:#484F58;
      cursor:pointer; font-size:13px; padding:2px 4px;
      border-radius:3px; line-height:1;
    }
    .close:hover { color:#8B949E; }
    .item {
      display: block; padding: 8px 12px;
      text-decoration: none; color: inherit;
      border-bottom: 1px solid #161B22;
      transition: background 0.1s;
    }
    .item:last-child { border-bottom: none; }
    .item:hover { background: #1C2128; }
    .item-title {
      font-size: 12px; color: #E6EDF3; font-weight: 500;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      display: block; margin-bottom: 2px;
    }
    .item-domain {
      font-size: 10px; color: #484F58;
      font-family: 'SF Mono', monospace;
    }
    .progress {
      height: 2px; background: #21262D;
    }
    .progress-bar {
      height: 2px; background: #7C6AF7;
      animation: shrink 8s linear forwards;
    }
    @keyframes shrink { from{width:100%} to{width:0%} }
  `;

  const style = document.createElement('style');
  style.textContent = css;

  const widget = document.createElement('div');
  widget.className = 'widget';

  const header = document.createElement('div');
  header.className = 'header';
  header.innerHTML = `<span class="title">◎ Dans ta mémoire</span>`;

  const closeBtn = document.createElement('button');
  closeBtn.className = 'close';
  closeBtn.textContent = '✕';
  closeBtn.onclick = () => host.remove();
  header.appendChild(closeBtn);

  widget.appendChild(header);

  for (const r of results) {
    const domain = new URL(r.url).hostname.replace('www.', '');
    const item = document.createElement('a');
    item.className = 'item';
    item.href = r.url;
    item.target = '_blank';
    item.rel = 'noreferrer';
    item.innerHTML = `
      <span class="item-title">${escapeHtml(r.title)}</span>
      <span class="item-domain">${escapeHtml(domain)}</span>
    `;
    widget.appendChild(item);
  }

  // Barre de progression auto-fermeture (8 secondes)
  const progress = document.createElement('div');
  progress.className = 'progress';
  const bar = document.createElement('div');
  bar.className = 'progress-bar';
  progress.appendChild(bar);
  widget.appendChild(progress);

  shadow.appendChild(style);
  shadow.appendChild(widget);

  setTimeout(() => host.remove(), 8000);
}

function escapeHtml(str: string): string {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}