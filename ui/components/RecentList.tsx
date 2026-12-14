// ui/components/RecentList.tsx
import { useState } from 'react';
import { clusterColor } from '../styles/clusterColors';
import type { RecentPage } from '../../storage/pagesRepository';
import { sendMessage } from '../../messaging/messageTypes';

interface RecentListProps {
  pages: RecentPage[];
  loading: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
}

export function RecentList({ pages, loading, hasMore, onLoadMore }: RecentListProps) {
  if (!loading && pages.length === 0) {
    return (
      <div style={s.empty}>
        <p style={s.emptyTitle}>Aucune page récente</p>
        <p style={s.emptyHint}>Les pages capturées apparaîtront ici.</p>
      </div>
    );
  }

  // Groupe par jour
  const groups = groupByDay(pages);

  return (
    <div style={s.scroll}>
      {groups.map(({ label, items }) => (
        <div key={label}>
          <div style={s.dayLabel}>{label}</div>
          {items.map((page) => (
            <RecentRow key={page.id} page={page} />
          ))}
        </div>
      ))}

      {hasMore && (
        <div style={s.loadMore}>
          <button style={s.loadMoreBtn} onClick={onLoadMore} disabled={loading}>
            {loading ? 'Chargement…' : 'Voir plus'}
          </button>
        </div>
      )}
    </div>
  );
}

function RecentRow({ page }: { page: RecentPage }) {
  const [showSummary, setShowSummary] = useState(false);
  const [cardCreated, setCardCreated] = useState(false);
  const domain = new URL(page.url).hostname.replace('www.', '');
  const date = page.capturedAt ? new Date(page.capturedAt) : new Date();
  const time = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const previewText = page.summary || page.excerpt;

  const handleCreateCard = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!previewText || cardCreated) return;
    const res = await sendMessage({
      type: 'CREATE_CARD',
      payload: {
        content: previewText,
        source: 'summary',
        pageId: page.id,
        pageTitle: page.title,
        pageUrl: page.url,
      },
    });
    if (res.type === 'CARD_DATA') {
      setCardCreated(true);
      window.dispatchEvent(new CustomEvent('sb-card-created'));
    }
  };

  const handleDelete = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    await sendMessage({ type: 'DELETE_PAGE', payload: { id: page.id } });
    window.dispatchEvent(new CustomEvent('sb-page-deleted', { detail: { id: page.id } }));
  };

  const handleTogglePin = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const res = await sendMessage({ type: 'TOGGLE_PIN', payload: { id: page.id } });
    if (res.type === 'PIN_UPDATED') {
      window.dispatchEvent(
        new CustomEvent('sb-page-pinned', { detail: { id: res.id, pinned: res.pinned } }),
      );
    }
  };

  const handleOpen = () => {
    sendMessage({ type: 'TOUCH_PAGE', payload: { id: page.id } }).catch(() => {});
  };

  return (
    <a
      href={page.url}
      target="_blank"
      rel="noreferrer"
      style={s.row}
      onClick={handleOpen}
      onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-hover)')}
      onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
    >
      {/* Pastille cluster */}
      <div style={{ ...s.dot, background: clusterColor(page.clusterId) }} />
      <div style={s.rowBody}>
        <div style={s.rowHeader}>
          <p style={s.rowTitle}>{page.title}</p>
          <div style={s.rowActions}>
            <button
              onClick={handleTogglePin}
              style={{
                ...s.actionBtn,
                color: page.pinned ? 'var(--accent)' : 'var(--text-muted)',
                opacity: page.pinned ? 1 : 0.45,
              }}
              title={page.pinned ? 'Désépingler (soumise à la rétention)' : 'Épingler (protéger de la purge)'}
            >
              ★
            </button>
            <button
              onClick={handleDelete}
              style={s.actionBtn}
              title="Supprimer cette page"
            >
              ✕
            </button>
          </div>
        </div>
        <div style={s.rowMeta}>
          <div style={s.rowMetaLeft}>
            <span style={s.rowDomain}>{domain}</span>
            {previewText && (
              <button
                type="button"
                style={s.summaryBtn}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowSummary((v) => !v);
                }}
              >
                {showSummary ? 'Masquer ▴' : 'Résumé ▾'}
              </button>
            )}
          </div>
          <span style={s.rowTime}>{time}</span>
        </div>
        {showSummary && previewText && (
          <div style={s.summaryBox}>
            <div style={s.summaryHeader}>
              <span style={s.summaryLabel}>{page.summary ? 'Résumé' : 'Extrait'}</span>
              <button
                type="button"
                style={s.cardBtn}
                onClick={handleCreateCard}
                disabled={cardCreated}
                title="Transformer en carte Remember"
              >
                {cardCreated ? '✓ Carte créée' : '+ Carte'}
              </button>
            </div>
            <p style={s.summaryText}>{previewText}</p>
          </div>
        )}
      </div>
    </a>
  );
}

function groupByDay(pages: RecentPage[]) {
  const groups: { label: string; items: RecentPage[] }[] = [];
  const map = new Map<string, RecentPage[]>();

  for (const page of pages) {
    const key = dayLabel(page.capturedAt);
    if (!map.has(key)) { map.set(key, []); groups.push({ label: key, items: map.get(key)! }); }
    map.get(key)!.push(page);
  }
  return groups;
}

function dayLabel(timestamp: number | string): string {
  const ts = typeof timestamp === 'number' ? timestamp : Number(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) {
    console.warn('[dayLabel] Timestamp invalide:', timestamp);
    return 'date inconnue';
  }
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);

  if (isSameDay(d, today)) return "Aujourd'hui";
  if (isSameDay(d, yesterday)) return 'Hier';
  return d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
}

function isSameDay(a: Date, b: Date) {
  return a.toDateString() === b.toDateString();
}

const s: Record<string, React.CSSProperties> = {
  scroll: { overflowY: 'auto', flex: 1 },
  dayLabel: {
    fontSize: 10, color: 'var(--text-muted)', padding: '10px 14px 4px',
    position: 'sticky', top: 0, background: 'var(--bg-base)', zIndex: 1,
    letterSpacing: '0.04em',
  },
  row: {
    display: 'flex', alignItems: 'flex-start', gap: 10,
    padding: '8px 14px', textDecoration: 'none', color: 'inherit',
    borderBottom: '1px solid var(--border-subtle)', transition: 'background 0.1s',
  },
  dot: { width: 6, height: 6, borderRadius: '50%', flexShrink: 0, marginTop: 5 },
  rowBody: { flex: 1, minWidth: 0 },
  rowTitle: {
    fontSize: 12, color: 'var(--text-primary)', fontWeight: 500,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    marginBottom: 2,
  },
  rowHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  rowActions: { display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 },
  rowMeta: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  rowMetaLeft: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 },
  rowDomain: { fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' },
  rowTime: { fontSize: 10, color: 'var(--text-muted)' },
  summaryBtn: {
    background: 'none',
    border: 'none',
    color: 'var(--accent)',
    fontSize: 10,
    cursor: 'pointer',
    padding: '0 2px',
    fontFamily: 'var(--font-ui)',
  },
  summaryBox: {
    marginTop: 6,
    padding: '6px 8px',
    background: 'var(--bg-surface)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm)',
  },
  summaryHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
  },
  summaryLabel: {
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
    fontSize: 9,
    padding: '1px 5px',
    cursor: 'pointer',
    fontFamily: 'var(--font-ui)',
  },
  summaryText: {
    fontSize: 11,
    color: 'var(--text-primary)',
    lineHeight: 1.45,
  },
  actionBtn: {
    background: 'none',
    border: 'none',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    fontSize: 11,
    padding: '2px 4px',
    borderRadius: 'var(--radius-sm)',
    lineHeight: 1,
    opacity: 0.5,
    transition: 'opacity 0.1s',
  },
  empty: {
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    justifyContent: 'center', height: '60%', padding: 32, textAlign: 'center',
  },
  emptyTitle: { fontSize: 13, color: 'var(--text-secondary)', fontWeight: 500, marginBottom: 4 },
  emptyHint: { fontSize: 12, color: 'var(--text-muted)' },
  loadMore: { display: 'flex', justifyContent: 'center', padding: 16 },
  loadMoreBtn: {
    background: 'none', border: '1px solid var(--border)',
    color: 'var(--text-muted)', fontSize: 11, cursor: 'pointer',
    padding: '5px 14px', borderRadius: 'var(--radius-sm)',
    fontFamily: 'var(--font-ui)',
  },
};