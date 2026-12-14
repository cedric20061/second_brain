// entrypoints/popup/Popup.tsx
import '../../ui/styles/tokens.css';
import { useEffect, useState } from 'react';
import { useSearch } from '../../ui/hooks/useSearch';
import { useRecent } from '../../ui/hooks/useRecent';
import { SearchBar } from '../../ui/components/SearchBar';
import { ResultCard } from '../../ui/components/ResultCard';
import { EmptyState } from '../../ui/components/EmptyState';
import { RecentList } from '../../ui/components/RecentList';
import { sendMessage } from '../../messaging/messageTypes';
import {
  addDomainToBlacklist,
  removeDomainFromBlacklist,
} from '../../storage/settingsStorage';

interface CurrentTabState {
  tabId: number;
  url: string;
  domain: string | null;
  captured: boolean;
  blacklisted: boolean;
  summary: string | null;
}

export default function Popup() {
  const { query, results, loading, error, search, clear } = useSearch();
  const hasQuery = query.trim().length > 0;
  const recent = useRecent(!hasQuery, 5);
  const [tabState, setTabState] = useState<CurrentTabState | null>(null);
  const [showTabSummary, setShowTabSummary] = useState(false);
  const [tabCardCreated, setTabCardCreated] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  useEffect(() => {
    browser.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
      if (!tab?.id || !tab.url || !/^https?:\/\//.test(tab.url)) return;
      const res = await sendMessage({ type: 'CHECK_PAGE_STATUS', payload: { url: tab.url } });
      if (res.type === 'PAGE_STATUS') {
        setTabState({
          tabId: tab.id,
          url: tab.url,
          domain: res.domain,
          captured: res.captured,
          blacklisted: res.blacklisted,
          summary: res.summary ?? null,
        });
      }
    });
  }, []);

  const handleManualCapture = async () => {
    if (!tabState || actionBusy) return;
    setActionBusy(true);
    setActionFeedback(null);
    const res = await sendMessage({
      type: 'MANUAL_CAPTURE_TAB',
      payload: { tabId: tabState.tabId },
    });
    setActionBusy(false);
    if (res.type === 'CAPTURE_OK') {
      setTabState((prev) =>
        prev
          ? { ...prev, captured: true, summary: res.summary ?? prev.summary }
          : prev,
      );
      setActionFeedback('Page mémorisée');
    } else if (res.type === 'ERROR') {
      setActionFeedback(res.message);
    }
  };

  const handleToggleBlacklist = async () => {
    if (!tabState?.domain || actionBusy) return;
    setActionBusy(true);
    setActionFeedback(null);
    if (tabState.blacklisted) {
      await removeDomainFromBlacklist(tabState.domain);
      setTabState((prev) => (prev ? { ...prev, blacklisted: false } : prev));
      setActionFeedback(`${tabState.domain} réautorisé`);
    } else {
      await addDomainToBlacklist(tabState.domain);
      setTabState((prev) => (prev ? { ...prev, blacklisted: true } : prev));
      setActionFeedback(`${tabState.domain} exclu`);
    }
    setActionBusy(false);
  };

  const handleCreateTabCard = async () => {
    if (!tabState?.summary || tabCardCreated) return;
    const res = await sendMessage({
      type: 'CREATE_CARD',
      payload: {
        content: tabState.summary,
        source: 'summary',
        pageUrl: tabState.url,
        pageTitle: tabState.domain,
      },
    });
    if (res.type === 'CARD_DATA') {
      setTabCardCreated(true);
      setActionFeedback('Carte ajoutée à Remember');
    }
  };

  return (
    <div style={styles.shell}>
      {/* Header */}
      <div style={styles.header}>
        <span style={styles.logo}>◎ Second Brain</span>
        <div style={styles.headerActions}>
          <button
            style={styles.iconBtn}
            onClick={() => browser.runtime.openOptionsPage()}
            title="Paramètres de capture"
          >
            ⚙
          </button>
          <button
            style={styles.iconBtn}
            onClick={() => browser.sidePanel.open({ windowId: browser.windows.WINDOW_ID_CURRENT })}
            title="Ouvrir l'explorateur"
          >
            ⊞
          </button>
        </div>
      </div>

      {/* Actions rapides sur la page courante */}
      {tabState && (
        <div style={styles.pageBar}>
          <button
            style={{
              ...styles.pageBtn,
              ...(tabState.captured ? styles.pageBtnActive : {}),
            }}
            onClick={handleManualCapture}
            disabled={actionBusy}
            title="Mémoriser cette page immédiatement (Alt+Shift+S)"
          >
            {actionBusy ? '…' : tabState.captured ? '✓ En mémoire' : '+ Mémoriser'}
          </button>
          {tabState.domain && (
            <button
              style={{
                ...styles.pageBtn,
                ...(tabState.blacklisted ? styles.pageBtnDanger : {}),
              }}
              onClick={handleToggleBlacklist}
              disabled={actionBusy}
              title={
                tabState.blacklisted
                  ? `Réautoriser ${tabState.domain}`
                  : `Ne plus capturer ${tabState.domain}`
              }
            >
              {tabState.blacklisted ? 'Site exclu' : 'Ignorer ce site'}
            </button>
          )}
          {tabState.summary && (
            <button
              style={{
                ...styles.pageBtn,
                ...(showTabSummary ? styles.pageBtnAccent : {}),
              }}
              onClick={() => setShowTabSummary((v) => !v)}
              title="Voir le résumé de cette page"
            >
              {showTabSummary ? 'Résumé ▴' : 'Résumé ▾'}
            </button>
          )}
          {actionFeedback && <span style={styles.feedback}>{actionFeedback}</span>}
        </div>
      )}

      {/* Résumé de la page courante (si mémorisée) */}
      {tabState?.summary && showTabSummary && (
        <div style={styles.currentSummaryBox}>
          <div style={styles.currentSummaryHeader}>
            <span style={styles.currentSummaryLabel}>Résumé de cette page</span>
            <button
              type="button"
              style={styles.cardBtn}
              onClick={handleCreateTabCard}
              disabled={tabCardCreated}
              title="Transformer ce résumé en carte Remember"
            >
              {tabCardCreated ? '✓ Carte créée' : '+ Carte'}
            </button>
          </div>
          <p style={styles.currentSummaryText}>{tabState.summary}</p>
        </div>
      )}

      {/* Search */}
      <div style={styles.searchWrapper}>
        <SearchBar
          value={query}
          onChange={search}
          onClear={clear}
          loading={loading}
          autoFocus
        />
      </div>

      {/* Results */}
      <div style={styles.results}>
        {error && <div style={styles.error}>{error}</div>}

        {hasQuery && !error && !loading && results.length === 0 && (
          <EmptyState query={query} />
        )}

        {hasQuery && results.map((r) => (
          <ResultCard key={r.id} result={r} query={query} showDelete />
        ))}

        {!hasQuery && !error && recent.pages.length > 0 && (
          <div style={styles.recentWrapper}>
            <p style={styles.recentTitle}>Dernières pages capturées</p>
            <RecentList
              pages={recent.pages}
              loading={recent.loading}
              hasMore={recent.hasMore}
              onLoadMore={recent.loadMore}
            />
          </div>
        )}

        {!hasQuery && !error && recent.loaded && !recent.loading && recent.pages.length === 0 && (
          <EmptyState query="" />
        )}
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  shell: {
    width: 400,
    maxHeight: 560,
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--bg-base)',
    overflow: 'hidden',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '10px 14px 6px',
    borderBottom: '1px solid var(--border)',
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
  },
  logo: {
    fontSize: 12,
    color: 'var(--accent)',
    fontWeight: 600,
    letterSpacing: '0.02em',
  },
  iconBtn: {
    background: 'none',
    border: 'none',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    fontSize: 15,
    padding: 4,
    borderRadius: 'var(--radius-sm)',
    lineHeight: 1,
  },
  pageBar: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '7px 12px',
    borderBottom: '1px solid var(--border)',
    background: 'var(--bg-surface)',
    flexWrap: 'wrap',
  },
  pageBtn: {
    background: 'var(--bg-base)',
    border: '1px solid var(--border)',
    color: 'var(--text-secondary)',
    fontSize: 11,
    padding: '4px 9px',
    borderRadius: 'var(--radius-sm)',
    cursor: 'pointer',
    fontFamily: 'var(--font-ui)',
  },
  pageBtnActive: {
    borderColor: 'rgba(63, 185, 80, 0.4)',
    color: 'var(--success)',
  },
  pageBtnDanger: {
    borderColor: 'rgba(248, 81, 73, 0.4)',
    color: 'var(--error)',
  },
  pageBtnAccent: {
    borderColor: 'rgba(124, 106, 247, 0.5)',
    color: 'var(--accent)',
  },
  currentSummaryBox: {
    padding: '8px 12px',
    borderBottom: '1px solid var(--border)',
    background: 'var(--bg-base)',
    maxHeight: 130,
    overflowY: 'auto',
  },
  currentSummaryHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  currentSummaryLabel: {
    display: 'block',
    fontSize: 9,
    color: 'var(--accent)',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  cardBtn: {
    background: 'none',
    border: '1px solid var(--border)',
    borderRadius: 3,
    color: 'var(--text-secondary)',
    fontSize: 10,
    padding: '1px 6px',
    cursor: 'pointer',
    fontFamily: 'var(--font-ui)',
  },
  currentSummaryText: {
    fontSize: 12,
    color: 'var(--text-primary)',
    lineHeight: 1.45,
  },
  feedback: {
    fontSize: 11,
    color: 'var(--text-muted)',
    marginLeft: 'auto',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    maxWidth: 150,
  },
  searchWrapper: {
    padding: '10px 12px',
    borderBottom: '1px solid var(--border)',
  },
  results: {
    flex: 1,
    overflowY: 'auto',
  },
  recentWrapper: {
    paddingTop: 8,
  },
  recentTitle: {
    fontSize: 10,
    color: 'var(--text-muted)',
    marginBottom: 4,
    paddingLeft: 14,
    letterSpacing: '0.04em',
  },
  error: {
    margin: 12,
    padding: '8px 12px',
    background: 'rgba(248, 81, 73, 0.1)',
    border: '1px solid rgba(248, 81, 73, 0.3)',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--error)',
    fontSize: 12,
  },
};