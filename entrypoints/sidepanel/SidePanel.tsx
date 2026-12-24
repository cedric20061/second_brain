// entrypoints/sidepanel/SidePanel.tsx
import '../../ui/styles/tokens.css';
import { useState, useCallback } from 'react';
import { useSearch } from '../../ui/hooks/useSearch';
import { useStats } from '../../ui/hooks/useStats';
import { useRecent } from '../../ui/hooks/useRecent';
import { useCards } from '../../ui/hooks/useCards';
import { SearchBar } from '../../ui/components/SearchBar';
import { ResultCard } from '../../ui/components/ResultCard';
import { EmptyState } from '../../ui/components/EmptyState';
import { GraphView } from '../../ui/components/GraphView';
import { Dashboard } from '../../ui/components/Dashboard';
import { RecentList } from '../../ui/components/RecentList';
import { RememberView } from '../../ui/components/RememberView';
import { sendMessage } from '../../messaging/messageTypes';
import type { SerializedGraph } from '../../core/graph/buildGraph';

type Tab = 'search' | 'recent' | 'remember' | 'graph' | 'stats';

export default function SidePanel() {
  const [tab, setTab] = useState<Tab>('search');
  const { query, results, loading: searchLoading, error, search, clear } = useSearch();
  const { stats, loading: statsLoading, refresh: refreshStats } = useStats(tab === 'stats');
  const { pages, loading: recentLoading, hasMore, loadMore } = useRecent(tab === 'recent');
  const searchRecent = useRecent(tab === 'search' && !query.trim(), 5);
  const {
    cards,
    dueCount,
    loading: cardsLoading,
    syncStatus,
    syncing,
    syncNow,
    create: createCard,
    update: updateCard,
    review: reviewCard,
    remove: deleteCard,
  } = useCards(tab === 'remember');
  const [graphData, setGraphData] = useState<SerializedGraph | null>(null);
  const [graphLoading, setGraphLoading] = useState(false);

  const handleBuildGraph = useCallback(async () => {
    setGraphLoading(true);
    const res = await sendMessage({ type: 'BUILD_GRAPH', payload: { limit: 300 } });
    setGraphLoading(false);
    if (res.type === 'GRAPH_DATA') setGraphData(res.graph);
  }, []);

  const TABS: { id: Tab; label: string; badge?: number }[] = [
    { id: 'search',   label: 'Recherche' },
    { id: 'recent',   label: 'Récents' },
    { id: 'remember', label: 'Remember', badge: dueCount > 0 ? dueCount : undefined },
    { id: 'graph',    label: 'Graphe' },
    { id: 'stats',    label: 'Stats' },
  ];

  const hasQuery = query.trim().length > 0;

  return (
    <div style={s.shell}>
      <div style={s.header}>
        <div style={s.headerTop}>
          <span style={s.logo}>◎ Second Brain</span>
          <button
            style={s.settingsBtn}
            onClick={() => browser.runtime.openOptionsPage()}
            title="Paramètres de capture"
          >
            ⚙
          </button>
        </div>
        <nav style={s.tabs}>
          {TABS.map(({ id, label, badge }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              style={{
                ...s.tabBtn,
                color: tab === id ? 'var(--text-primary)' : 'var(--text-muted)',
                borderBottom: tab === id ? '2px solid var(--accent)' : '2px solid transparent',
              }}
            >
              {label}
              {badge !== undefined && <span style={s.tabBadge}>{badge}</span>}
            </button>
          ))}
        </nav>
      </div>

      {tab === 'search' && (
        <div style={s.tabPanel}>
          <div style={s.searchBox}>
            <SearchBar value={query} onChange={search} onClear={clear} loading={searchLoading} autoFocus />
            {hasQuery && results.length > 0 && (
              <p style={s.count}>{results.length} résultat{results.length > 1 ? 's' : ''}</p>
            )}
          </div>
          <div style={s.scroll}>
            {error && <div style={s.error}>{error}</div>}

            {hasQuery && !error && !searchLoading && results.length === 0 && (
              <EmptyState query={query} />
            )}

            {hasQuery && results.map((r) => (
              <ResultCard key={r.id} result={r} query={query} showDelete />
            ))}

            {!hasQuery && !error && searchRecent.pages.length > 0 && (
              <div style={s.recentWrapper}>
                <p style={s.recentTitle}>Dernières pages capturées</p>
                <RecentList
                  pages={searchRecent.pages}
                  loading={searchRecent.loading}
                  hasMore={searchRecent.hasMore}
                  onLoadMore={searchRecent.loadMore}
                />
              </div>
            )}

            {!hasQuery && !error && searchRecent.loaded && !searchRecent.loading && searchRecent.pages.length === 0 && (
              <EmptyState query="" />
            )}
          </div>
        </div>
      )}

      {tab === 'recent' && (
        <div style={s.tabPanel}>
          <RecentList
            pages={pages}
            loading={recentLoading}
            hasMore={hasMore}
            onLoadMore={loadMore}
          />
        </div>
      )}

      {tab === 'remember' && (
        <div style={s.tabPanel}>
          <RememberView
            cards={cards}
            loading={cardsLoading}
            syncStatus={syncStatus}
            syncing={syncing}
            onSyncNow={syncNow}
            onCreate={createCard}
            onUpdate={updateCard}
            onReview={reviewCard}
            onDelete={deleteCard}
          />
        </div>
      )}

      {tab === 'graph' && (
        <div style={s.tabPanel}>
          <GraphView data={graphData} loading={graphLoading} onBuild={handleBuildGraph} />
        </div>
      )}

      {tab === 'stats' && (
        <Dashboard stats={stats} loading={statsLoading} onRefresh={refreshStats} />
      )}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  shell: {
    display: 'flex', flexDirection: 'column',
    height: '100vh', background: 'var(--bg-base)', overflow: 'hidden',
  },
  header: { padding: '12px 14px 0', borderBottom: '1px solid var(--border)' },
  headerTop: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  logo: { fontSize: 12, color: 'var(--accent)', fontWeight: 600 },
  settingsBtn: {
    background: 'none', border: 'none', color: 'var(--text-muted)',
    cursor: 'pointer', fontSize: 14, padding: '2px 4px', borderRadius: 'var(--radius-sm)', lineHeight: 1,
  },
  tabs: { display: 'flex', gap: 2 },
  tabBtn: {
    background: 'none', border: 'none', padding: '6px 7px',
    fontSize: 11, cursor: 'pointer', fontFamily: 'var(--font-ui)',
    transition: 'color 0.1s, border-color 0.1s',
    display: 'inline-flex', alignItems: 'center', gap: 4,
  },
  tabBadge: {
    fontSize: 9, fontFamily: 'var(--font-mono)',
    background: 'var(--accent)', color: '#fff',
    borderRadius: 8, padding: '0 5px', lineHeight: '14px',
  },
  tabPanel: { flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  searchBox: { padding: '10px 12px 6px', borderBottom: '1px solid var(--border)' },
  count: { fontSize: 11, color: 'var(--text-muted)', marginTop: 6, paddingLeft: 2 },
  scroll: { flex: 1, overflowY: 'auto' },
  error: {
    margin: 12, padding: '8px 12px',
    background: 'rgba(248,81,73,0.1)', border: '1px solid rgba(248,81,73,0.3)',
    borderRadius: 'var(--radius-sm)', color: 'var(--error)', fontSize: 12,
  },
  recentWrapper: { paddingTop: 8 },
  recentTitle: { fontSize: 10, color: 'var(--text-muted)', marginBottom: 4, paddingLeft: 14, letterSpacing: '0.04em' },
};