// entrypoints/newtab/NewTab.tsx
import '../../ui/styles/tokens.css';
import { useCallback, useEffect, useState } from 'react';
import { sendMessage } from '../../messaging/messageTypes';
import { getSettings, onSettingsChanged } from '../../storage/settingsStorage';
import { useSearch } from '../../ui/hooks/useSearch';
import { SearchBar } from '../../ui/components/SearchBar';
import { ResultCard } from '../../ui/components/ResultCard';
import type { CardSource, RememberCard } from '../../storage/cardsRepository';
import type { ReviewRating } from '../../core/remember/sm2';

type SearchMode = 'web' | 'memory';

const SOURCE_LABELS: Record<CardSource, string> = {
  highlight: 'surlignage',
  summary: 'résumé',
  manual: 'manuel',
};

export default function NewTab() {
  const [now, setNow] = useState(() => new Date());
  const [searchMode, setSearchMode] = useState<SearchMode>('web');
  const [webQuery, setWebQuery] = useState('');
  const { query, results, loading: searchLoading, error: searchError, search, clear } = useSearch();

  const [cardEnabled, setCardEnabled] = useState(true);
  const [dueCard, setDueCard] = useState<RememberCard | null>(null);
  const [dueCount, setDueCount] = useState(0);
  const [cardLoaded, setCardLoaded] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewedInTab, setReviewedInTab] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  // Horloge en direct
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(id);
  }, []);

  const loadDueCard = useCallback(async (excludeId?: number | null) => {
    const res = await sendMessage({
      type: 'GET_DUE_CARD',
      payload: { excludeId: excludeId ?? null, fallbackAny: false },
    });
    if (res?.type === 'DUE_CARD_DATA') {
      setDueCard(res.card);
      setDueCount(res.dueCount);
    }
    setCardLoaded(true);
  }, []);

  useEffect(() => {
    getSettings().then((s) => {
      const enabled = s.reminders.enabled && s.reminders.newTabCardEnabled;
      setCardEnabled(enabled);
      if (enabled) {
        loadDueCard();
        // Synchronise en tâche de fond avec le mobile si un compte est connecté
        sendMessage({ type: 'GET_SYNC_STATUS' })
          .then((res) => {
            if (res?.type === 'SYNC_STATUS_DATA' && res.status.connected) {
              return sendMessage({ type: 'SYNC_CARDS' }).then(() => loadDueCard());
            }
          })
          .catch(() => {});
      } else {
        setCardLoaded(true);
      }
    });

    return onSettingsChanged((s) => {
      const enabled = s.reminders.enabled && s.reminders.newTabCardEnabled;
      setCardEnabled(enabled);
      if (enabled) {
        loadDueCard();
      } else {
        setDueCard(null);
      }
    });
  }, [loadDueCard]);

  const handleWebSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = webQuery.trim();
    if (!q) return;

    if (/^https?:\/\//i.test(q)) {
      window.location.href = q;
      return;
    }
    if (/^[a-z0-9-]+(\.[a-z]{2,})(\/.*)?$/i.test(q) && !q.includes(' ')) {
      window.location.href = `https://${q}`;
      return;
    }
    window.location.href = `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  };

  const handleReview = async (rating: ReviewRating) => {
    if (!dueCard || reviewBusy) return;
    setReviewBusy(true);
    const currentId = dueCard.id;
    const res = await sendMessage({
      type: 'REVIEW_CARD',
      payload: { id: currentId, rating },
    });
    setReviewBusy(false);

    if (res?.type === 'CARD_DATA') {
      setReviewedInTab((n) => n + 1);
      await loadDueCard(currentId);
    }
  };

  const handleSkipCard = async () => {
    if (!dueCard) return;
    if (dueCount <= 1) {
      setDismissed(true);
      return;
    }
    await loadDueCard(dueCard.id);
  };

  const handleOpenSidePanel = () => {
    browser.sidePanel
      .open({ windowId: browser.windows.WINDOW_ID_CURRENT })
      .catch(() => {});
  };

  const timeStr = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  const hasMemoryQuery = searchMode === 'memory' && query.trim().length > 0;

  return (
    <div style={s.page}>
      {/* Barre supérieure discrète */}
      <header style={s.topBar}>
        <span style={s.brand}>◎ Second Brain</span>
        <div style={s.topActions}>
          <button
            type="button"
            style={s.topBtn}
            onClick={handleOpenSidePanel}
            title="Ouvrir l’explorateur Second Brain"
          >
            ⊞ Explorateur
          </button>
          <button
            type="button"
            style={s.topBtn}
            onClick={() => browser.runtime.openOptionsPage()}
            title="Paramètres et rappels"
          >
            ⚙ Paramètres
          </button>
        </div>
      </header>

      <main style={s.center}>
        {/* Horloge + date */}
        <div style={s.clockWrap}>
          <div style={s.clock}>{timeStr}</div>
          <div style={s.date}>{capitalize(dateStr)}</div>
        </div>

        {/* Barre de recherche duale (Web / Mémoire) */}
        <div style={s.searchSection}>
          <div style={s.modeRow}>
            <button
              type="button"
              onClick={() => setSearchMode('web')}
              style={{ ...s.modePill, ...(searchMode === 'web' ? s.modePillActive : {}) }}
            >
              Web
            </button>
            <button
              type="button"
              onClick={() => setSearchMode('memory')}
              style={{ ...s.modePill, ...(searchMode === 'memory' ? s.modePillActive : {}) }}
            >
              Mémoire Second Brain
            </button>
          </div>

          {searchMode === 'web' ? (
            <form onSubmit={handleWebSubmit} style={s.webForm}>
              <span style={s.webIcon}>⌕</span>
              <input
                type="text"
                value={webQuery}
                onChange={(e) => setWebQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Tab' && !webQuery) {
                    e.preventDefault();
                    setSearchMode('memory');
                  }
                }}
                placeholder="Rechercher sur Google ou saisir une URL… (Tab → Mémoire)"
                autoFocus
                style={s.webInput}
              />
              {webQuery && (
                <button
                  type="button"
                  onClick={() => setWebQuery('')}
                  style={s.clearBtn}
                  title="Effacer"
                >
                  ✕
                </button>
              )}
            </form>
          ) : (
            <div
              onKeyDown={(e) => {
                if (e.key === 'Tab' && !query) {
                  e.preventDefault();
                  setSearchMode('web');
                }
              }}
            >
              <SearchBar
                value={query}
                onChange={search}
                onClear={clear}
                loading={searchLoading}
                autoFocus
              />
            </div>
          )}

          {/* Résultats instantanés de la mémoire */}
          {hasMemoryQuery && (
            <div style={s.resultsBox}>
              {searchError && <div style={s.errorBox}>{searchError}</div>}
              {!searchError && !searchLoading && results.length === 0 && (
                <p style={s.noResults}>Aucun résultat en mémoire pour « {query} ».</p>
              )}
              {results.slice(0, 6).map((r) => (
                <ResultCard key={r.id} result={r} query={query} />
              ))}
            </div>
          )}
        </div>

        {/* Carte Remember due (si activée dans les options) */}
        {cardEnabled && cardLoaded && !dismissed && !hasMemoryQuery && (
          <section style={s.cardSection}>
            {dueCard ? (
              <div style={s.rememberCard}>
                <div style={s.cardHeader}>
                  <div style={s.cardHeaderLeft}>
                    <span style={s.cardTag}>✦ Remember</span>
                    <span style={s.sourceBadge}>{SOURCE_LABELS[dueCard.source]}</span>
                    <span style={s.dueCounter}>
                      {dueCount} carte{dueCount > 1 ? 's' : ''} à réviser
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleSkipCard}
                    style={s.skipBtn}
                    title={dueCount > 1 ? 'Voir une autre carte due' : 'Masquer sur cet onglet'}
                  >
                    {dueCount > 1 ? 'Autre carte →' : 'Plus tard'}
                  </button>
                </div>

                <p style={s.cardContent}>{dueCard.content}</p>

                {dueCard.note && <p style={s.cardNote}>{dueCard.note}</p>}

                {dueCard.pageUrl && (
                  <a
                    href={dueCard.pageUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={s.sourceLink}
                  >
                    ↗ {dueCard.pageTitle || safeDomain(dueCard.pageUrl)}
                  </a>
                )}

                <div style={s.ratingRow}>
                  <button
                    type="button"
                    disabled={reviewBusy}
                    onClick={() => handleReview('forgot')}
                    style={{ ...s.ratingBtn, ...s.ratingForgot }}
                  >
                    <span>J’avais oublié</span>
                    <span style={s.ratingHint}>12 h</span>
                  </button>
                  <button
                    type="button"
                    disabled={reviewBusy}
                    onClick={() => handleReview('good')}
                    style={{ ...s.ratingBtn, ...s.ratingGood }}
                  >
                    <span>Je savais</span>
                    <span style={s.ratingHint}>{nextGoodHint(dueCard)}</span>
                  </button>
                  <button
                    type="button"
                    disabled={reviewBusy}
                    onClick={() => handleReview('easy')}
                    style={{ ...s.ratingBtn, ...s.ratingEasy }}
                  >
                    <span>Facile</span>
                    <span style={s.ratingHint}>{nextEasyHint(dueCard)}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div style={s.allDonePill}>
                <span style={{ color: 'var(--accent)' }}>✦</span>
                <span>
                  {reviewedInTab > 0
                    ? `Bravo ! ${reviewedInTab} carte${reviewedInTab > 1 ? 's' : ''} révisée${reviewedInTab > 1 ? 's' : ''} — tout est à jour.`
                    : 'Remember : toutes tes cartes sont à jour.'}
                </span>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

function nextGoodHint(card: RememberCard): string {
  if (card.reps === 0) return '1 j';
  if (card.reps === 1) return '6 j';
  return `${Math.max(1, Math.round(card.interval * card.ease))} j`;
}

function nextEasyHint(card: RememberCard): string {
  if (card.reps === 0) return '3 j';
  if (card.reps === 1) return '8 j';
  return `${Math.max(2, Math.round(card.interval * card.ease * 1.3))} j`;
}

function capitalize(str: string): string {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : str;
}

function safeDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

const s: Record<string, React.CSSProperties> = {
  page: {
    minHeight: '100vh',
    background: 'var(--bg-base)',
    color: 'var(--text-primary)',
    display: 'flex',
    flexDirection: 'column',
  },
  topBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '16px 24px',
  },
  brand: {
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--accent)',
    letterSpacing: '0.02em',
  },
  topActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  topBtn: {
    background: 'var(--bg-surface)',
    border: '1px solid var(--border)',
    color: 'var(--text-secondary)',
    fontSize: 11,
    padding: '5px 10px',
    borderRadius: 'var(--radius-sm)',
    cursor: 'pointer',
    fontFamily: 'var(--font-ui)',
  },
  center: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '20px 20px 64px',
    gap: 28,
    maxWidth: 680,
    width: '100%',
    margin: '0 auto',
  },
  clockWrap: {
    textAlign: 'center',
  },
  clock: {
    fontSize: 56,
    fontWeight: 600,
    letterSpacing: '-0.03em',
    fontFamily: 'var(--font-mono)',
    color: 'var(--text-primary)',
    lineHeight: 1.05,
  },
  date: {
    fontSize: 14,
    color: 'var(--text-secondary)',
    marginTop: 6,
  },
  searchSection: {
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  modeRow: {
    display: 'flex',
    justifyContent: 'center',
    gap: 6,
  },
  modePill: {
    background: 'none',
    border: '1px solid transparent',
    color: 'var(--text-muted)',
    fontSize: 11,
    padding: '4px 10px',
    borderRadius: 'var(--radius-sm)',
    cursor: 'pointer',
    fontFamily: 'var(--font-ui)',
  },
  modePillActive: {
    background: 'var(--bg-surface)',
    borderColor: 'var(--border)',
    color: 'var(--text-primary)',
  },
  webForm: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    background: 'var(--bg-surface)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-md)',
    padding: '0 12px',
    height: 42,
  },
  webIcon: {
    color: 'var(--text-muted)',
    fontSize: 15,
    flexShrink: 0,
  },
  webInput: {
    flex: 1,
    background: 'none',
    border: 'none',
    outline: 'none',
    color: 'var(--text-primary)',
    fontSize: 13,
    fontFamily: 'var(--font-ui)',
  },
  clearBtn: {
    background: 'none',
    border: 'none',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    fontSize: 12,
    padding: 4,
  },
  resultsBox: {
    marginTop: 4,
    background: 'var(--bg-surface)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-md)',
    maxHeight: 340,
    overflowY: 'auto',
  },
  errorBox: {
    padding: '10px 14px',
    color: 'var(--error)',
    fontSize: 12,
  },
  noResults: {
    padding: '16px 14px',
    textAlign: 'center',
    color: 'var(--text-muted)',
    fontSize: 12,
  },
  cardSection: {
    width: '100%',
  },
  rememberCard: {
    background: 'var(--bg-surface)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-md)',
    padding: '18px 20px',
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    boxShadow: '0 10px 30px rgba(0, 0, 0, 0.25)',
  },
  cardHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  cardHeaderLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  cardTag: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--accent)',
    letterSpacing: '0.02em',
  },
  sourceBadge: {
    fontSize: 9,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    color: 'var(--accent)',
    background: 'var(--accent-dim)',
    padding: '1px 6px',
    borderRadius: 3,
    fontFamily: 'var(--font-mono)',
  },
  dueCounter: {
    fontSize: 11,
    color: 'var(--text-muted)',
    fontFamily: 'var(--font-mono)',
  },
  skipBtn: {
    background: 'none',
    border: 'none',
    color: 'var(--text-muted)',
    fontSize: 11,
    cursor: 'pointer',
    fontFamily: 'var(--font-ui)',
    padding: '2px 6px',
  },
  cardContent: {
    fontSize: 14,
    color: 'var(--text-primary)',
    lineHeight: 1.6,
    whiteSpace: 'pre-wrap',
  },
  cardNote: {
    fontSize: 12,
    color: 'var(--text-secondary)',
    borderLeft: '2px solid var(--accent)',
    paddingLeft: 10,
    lineHeight: 1.5,
  },
  sourceLink: {
    fontSize: 11,
    color: 'var(--text-muted)',
    textDecoration: 'none',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    display: 'block',
  },
  ratingRow: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr 1fr',
    gap: 8,
    marginTop: 4,
  },
  ratingBtn: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 2,
    padding: '9px 8px',
    borderRadius: 'var(--radius-sm)',
    border: '1px solid var(--border)',
    background: 'var(--bg-base)',
    cursor: 'pointer',
    fontSize: 12,
    fontWeight: 500,
    fontFamily: 'var(--font-ui)',
  },
  ratingForgot: { borderColor: 'rgba(248, 81, 73, 0.45)', color: 'var(--error)' },
  ratingGood: { borderColor: 'rgba(124, 106, 247, 0.55)', color: 'var(--accent)' },
  ratingEasy: { borderColor: 'rgba(63, 185, 80, 0.45)', color: 'var(--success)' },
  ratingHint: { fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' },
  allDonePill: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    width: '100%',
    padding: '10px 14px',
    background: 'var(--bg-surface)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-md)',
    fontSize: 12,
    color: 'var(--text-secondary)',
  },
};
