// entrypoints/content.ts
import { extractContent, extractPagePreview } from '../core/extraction/extractContent';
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
    let suggestionsChecked = false;
    let suggestionsShown = false;

    const resetForNewUrl = () => {
      currentUrl = location.href;
      visibleSeconds = 0;
      maxScrollPercent = computeScrollPercent();
      captured = false;
      suggestionsChecked = false;
      suggestionsShown = false;
      document.getElementById('sb-widget-host')?.remove();
    };

    // Recherche rapide de suggestions en lecture seule (découplée des seuils stricts de capture)
    const tryCheckSuggestions = () => {
      if (suggestionsChecked) return;
      if (visibleSeconds < 2) return;
      if (shouldSkipUrl(location.href, settings).skip) {
        suggestionsChecked = true;
        return;
      }

      const preview = extractPagePreview(document, location.href);
      suggestionsChecked = true;
      if (!preview) return;

      const requestedUrl = location.href;
      sendMessage({ type: 'FIND_SUGGESTIONS', payload: preview })
        .then((res) => {
          if (location.href !== requestedUrl || suggestionsShown) return;
          if (res?.type === 'SUGGESTIONS_DATA' && res.results.length > 0) {
            suggestionsShown = true;
            injectSuggestionWidget(res.results);
          }
        })
        .catch(() => {});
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
      sendMessage({ type: 'CAPTURE_PAGE', payload: page }).catch(() => {});
    };

    // Charge les réglages puis démarre le suivi d'engagement
    getSettings().then((loaded) => {
      settings = loaded;
      maxScrollPercent = computeScrollPercent();
      tryCheckSuggestions();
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
      if (document.visibilityState !== 'visible') return;
      if (captured && suggestionsChecked) return;
      visibleSeconds += 1;
      tryCheckSuggestions();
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
          if (!suggestionsShown) {
            suggestionsShown = true;
            injectSuggestionWidget(message.results);
          }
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
  const widgetPresent = Boolean(document.getElementById('sb-widget-host'));
  host.style.cssText = widgetPresent
    ? 'position:fixed;top:20px;right:20px;z-index:2147483647;'
    : 'position:fixed;bottom:20px;right:20px;z-index:2147483647;';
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

// ── Widget de suggestions (« Pourquoi ce lien ? ») ────────────────────────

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
      width: 310px;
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
    .item-wrap {
      border-bottom: 1px solid #21262D;
      transition: background 0.1s;
    }
    .item-wrap:last-of-type { border-bottom: none; }
    .item-wrap:hover { background: #1C2128; }
    .item {
      display: block; padding: 8px 12px 4px;
      text-decoration: none; color: inherit;
    }
    .item-top {
      display: flex; align-items: center; justify-content: space-between; gap: 6px;
      margin-bottom: 2px;
    }
    .item-title {
      font-size: 12px; color: #E6EDF3; font-weight: 500;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      flex: 1;
    }
    .item-score {
      font-size: 10px; color: #7C6AF7; background: rgba(124,106,247,0.15);
      padding: 1px 5px; border-radius: 3px; font-family: 'SF Mono', monospace;
      flex-shrink: 0;
    }
    .item-domain {
      font-size: 10px; color: #484F58;
      font-family: 'SF Mono', monospace;
    }
    .why-bar {
      display: flex; align-items: center; justify-content: space-between; gap: 6px;
      padding: 2px 12px 8px; flex-wrap: wrap;
    }
    .chips { display: flex; gap: 4px; flex-wrap: wrap; }
    .chip {
      font-size: 9px; color: #E3A952; background: rgba(227,169,82,0.12);
      padding: 1px 5px; border-radius: 3px; font-family: 'SF Mono', monospace;
    }
    .why-btn {
      background: none; border: none; color: #8B949E;
      font-size: 10px; cursor: pointer; padding: 1px 4px;
      margin-left: auto;
    }
    .why-btn:hover { color: #E6EDF3; }
    .why-box {
      display: none;
      margin: 0 12px 8px;
      padding: 7px 9px;
      background: #0D1117;
      border: 1px solid #21262D;
      border-radius: 5px;
      font-size: 11px;
      color: #8B949E;
      line-height: 1.45;
    }
    .why-box.open { display: block; }
    .why-label {
      font-size: 9px; color: #7C6AF7; text-transform: uppercase;
      letter-spacing: 0.04em; margin-bottom: 3px; display: block;
    }
    .why-quote {
      color: #E6EDF3; font-style: italic; margin-bottom: 5px; display: block;
    }
    .progress {
      height: 2px; background: #21262D;
    }
    .progress-bar {
      height: 2px; background: #7C6AF7;
      animation: shrink 10s linear forwards;
    }
    .widget.paused .progress-bar {
      animation-play-state: paused;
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

  let isExpanded = false;

  for (const r of results) {
    const domain = new URL(r.url).hostname.replace('www.', '');
    const pct = Math.round(r.score * 100);

    const wrap = document.createElement('div');
    wrap.className = 'item-wrap';

    const item = document.createElement('a');
    item.className = 'item';
    item.href = r.url;
    item.target = '_blank';
    item.rel = 'noreferrer';
    item.addEventListener('click', () => {
      sendMessage({ type: 'TOUCH_PAGE', payload: { id: r.id } }).catch(() => {});
    });
    item.innerHTML = `
      <div class="item-top">
        <span class="item-title">${escapeHtml(r.title)}</span>
        <span class="item-score">${pct}%</span>
      </div>
      <span class="item-domain">${escapeHtml(domain)}</span>
    `;
    wrap.appendChild(item);

    const hasKeywords = r.commonKeywords && r.commonKeywords.length > 0;
    const hasDetail = Boolean(r.closestSentence || r.summary);

    if (hasKeywords || hasDetail) {
      const bar = document.createElement('div');
      bar.className = 'why-bar';

      if (hasKeywords) {
        const chips = document.createElement('div');
        chips.className = 'chips';
        chips.innerHTML = r.commonKeywords!
          .map((kw) => `<span class="chip">${escapeHtml(kw)}</span>`)
          .join('');
        bar.appendChild(chips);
      }

      if (hasDetail) {
        const whyBox = document.createElement('div');
        whyBox.className = 'why-box';

        let detailHtml = '';
        if (r.closestSentence) {
          detailHtml += `<span class="why-label">Passage proche</span><span class="why-quote">« ${escapeHtml(r.closestSentence)} »</span>`;
        }
        if (r.summary && r.summary !== r.closestSentence) {
          detailHtml += `<span class="why-label">Résumé</span><span>${escapeHtml(r.summary)}</span>`;
        }
        whyBox.innerHTML = detailHtml;

        const whyBtn = document.createElement('button');
        whyBtn.className = 'why-btn';
        whyBtn.textContent = 'Pourquoi ? ▾';
        whyBtn.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const open = whyBox.classList.toggle('open');
          whyBtn.textContent = open ? 'Masquer ▴' : 'Pourquoi ? ▾';
          isExpanded = open || Boolean(widget.querySelector('.why-box.open'));
          if (isExpanded) widget.classList.add('paused');
        };
        bar.appendChild(whyBtn);
        wrap.appendChild(bar);
        wrap.appendChild(whyBox);
      } else {
        wrap.appendChild(bar);
      }
    }

    widget.appendChild(wrap);
  }

  // Barre de progression auto-fermeture (10 secondes, en pause au survol ou si ouvert)
  const progress = document.createElement('div');
  progress.className = 'progress';
  const bar = document.createElement('div');
  bar.className = 'progress-bar';
  progress.appendChild(bar);
  widget.appendChild(progress);

  let hovered = false;
  let remainingMs = 10000;
  let lastTick = Date.now();

  widget.addEventListener('mouseenter', () => {
    hovered = true;
    widget.classList.add('paused');
  });
  widget.addEventListener('mouseleave', () => {
    hovered = false;
    if (!isExpanded) widget.classList.remove('paused');
    lastTick = Date.now();
  });

  const timer = window.setInterval(() => {
    if (!document.getElementById('sb-widget-host')) {
      window.clearInterval(timer);
      return;
    }
    const now = Date.now();
    if (!hovered && !isExpanded) {
      remainingMs -= now - lastTick;
      if (remainingMs <= 0) {
        window.clearInterval(timer);
        host.remove();
      }
    }
    lastTick = now;
  }, 250);

  shadow.appendChild(style);
  shadow.appendChild(widget);
}

function escapeHtml(str: string): string {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}