// ui/components/ResultCard.tsx
import { useState } from 'react';
import type { SearchResult } from '../../core/types';
import { sendMessage } from '../../messaging/messageTypes';

interface ResultCardProps {
  result: SearchResult;
  query: string;
  showDelete?: boolean;
  onDelete?: () => void;
}

export function ResultCard({ result, query, showDelete = false, onDelete }: ResultCardProps) {
  const [showSummary, setShowSummary] = useState(false);
  const [cardCreated, setCardCreated] = useState(false);
  const domain = new URL(result.url).hostname.replace('www.', '');
  const ago = formatAgo(result.capturedAt);
  const scorePercent = Math.round(result.score * 100);
  const previewText = result.summary || result.excerpt;

  const handleCreateCard = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!previewText || cardCreated) return;
    const res = await sendMessage({
      type: 'CREATE_CARD',
      payload: {
        content: previewText,
        source: 'summary',
        pageId: result.id,
        pageTitle: result.title,
        pageUrl: result.url,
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
    if (onDelete) {
      onDelete();
    } else {
      await sendMessage({ type: 'DELETE_PAGE', payload: { id: result.id } });
      window.dispatchEvent(new CustomEvent('sb-page-deleted', { detail: { id: result.id } }));
    }
  };

  return (
    <a
      href={result.url}
      target="_blank"
      rel="noreferrer"
      style={styles.card}
      onClick={() => {
        sendMessage({ type: 'TOUCH_PAGE', payload: { id: result.id } }).catch(() => {});
      }}
      onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-hover)')}
      onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
    >
      {/* Ligne titre + score */}
      <div style={styles.header}>
        <span style={styles.title}>{highlight(result.title, query)}</span>
        <span style={styles.score} title="Score de pertinence">
          {scorePercent}
        </span>
        {showDelete && (
          <button
            onClick={handleDelete}
            style={styles.deleteBtn}
            title="Supprimer cette page"
          >
            ✕
          </button>
        )}
      </div>

      {/* URL */}
      <span style={styles.url}>{domain}</span>

      {/* Extrait compact (quand le résumé n'est pas déplié) */}
      {!showSummary && result.excerpt && (
        <p style={styles.excerpt}>{result.excerpt.slice(0, 120)}…</p>
      )}

      {/* Résumé dépliable */}
      {showSummary && previewText && (
        <div style={styles.summaryBox}>
          <div style={styles.summaryHeader}>
            <span style={styles.summaryLabel}>
              {result.summary ? 'Résumé' : 'Extrait'}
            </span>
            <button
              type="button"
              style={styles.cardBtn}
              onClick={handleCreateCard}
              disabled={cardCreated}
              title="Transformer en carte Remember"
            >
              {cardCreated ? '✓ Carte créée' : '+ Carte'}
            </button>
          </div>
          <p style={styles.summaryText}>{previewText}</p>
        </div>
      )}

      {/* Footer : date + bouton résumé + mots-clés matchés */}
      <div style={styles.footer}>
        <div style={styles.footerLeft}>
          <span style={styles.meta}>{ago}</span>
          {previewText && (
            <button
              type="button"
              style={styles.summaryToggle}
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
        {result.matchedTerms && result.matchedTerms.length > 0 && (
          <div style={styles.terms}>
            {result.matchedTerms.slice(0, 4).map((t) => (
              <span key={t} style={styles.term}>{t}</span>
            ))}
          </div>
        )}
      </div>
    </a>
  );
}

// Surligne les termes de la requête dans le titre
function highlight(text: string, query: string): React.ReactNode {
  if (!query.trim()) return text;
  const terms = query.trim().split(/\s+/).filter((t) => t.length > 2);
  if (terms.length === 0) return text;

  const regex = new RegExp(`(${terms.map(escapeRegex).join('|')})`, 'gi');
  const parts = text.split(regex);

  return parts.map((part, i) =>
    regex.test(part) ? (
      <mark key={i} style={styles.mark}>{part}</mark>
    ) : (
      part
    )
  );
}

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatAgo(timestamp: number | string): string {
  const ts = typeof timestamp === 'number' ? timestamp : Number(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) {
    console.warn('[formatAgo] Timestamp invalide:', timestamp);
    return 'date inconnue';
  }
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60_000);
  const h = Math.floor(diff / 3_600_000);
  const d = Math.floor(diff / 86_400_000);
  if (m < 2) return "à l'instant";
  if (m < 60) return `il y a ${m} min`;
  if (h < 24) return `il y a ${h}h`;
  if (d < 7) return `il y a ${d}j`;
  return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

const styles: Record<string, React.CSSProperties> = {
  card: {
    display: 'block',
    padding: '10px 14px',
    textDecoration: 'none',
    color: 'inherit',
    borderBottom: '1px solid var(--border-subtle)',
    transition: 'background 0.1s',
    cursor: 'pointer',
    background: 'transparent',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 8,
    marginBottom: 2,
  },
  title: {
    color: 'var(--text-primary)',
    fontSize: 13,
    fontWeight: 500,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    flex: 1,
  },
  score: {
    fontSize: 10,
    color: 'var(--accent)',
    fontFamily: 'var(--font-mono)',
    background: 'var(--accent-dim)',
    padding: '1px 5px',
    borderRadius: 3,
    flexShrink: 0,
  },
  url: {
    fontSize: 11,
    color: 'var(--text-muted)',
    fontFamily: 'var(--font-mono)',
    display: 'block',
    marginBottom: 4,
  },
  excerpt: {
    fontSize: 12,
    color: 'var(--text-secondary)',
    lineHeight: 1.5,
    marginBottom: 6,
    display: '-webkit-box',
    WebkitLineClamp: 2,
    WebkitBoxOrient: 'vertical',
    overflow: 'hidden',
  } as React.CSSProperties,
  footer: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  footerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  summaryToggle: {
    background: 'none',
    border: 'none',
    color: 'var(--accent)',
    fontSize: 11,
    cursor: 'pointer',
    padding: '1px 4px',
    fontFamily: 'var(--font-ui)',
  },
  summaryBox: {
    background: 'var(--bg-surface)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm)',
    padding: '7px 9px',
    marginBottom: 8,
  },
  summaryHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 3,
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
    fontSize: 10,
    padding: '1px 6px',
    cursor: 'pointer',
    fontFamily: 'var(--font-ui)',
  },
  summaryText: {
    fontSize: 12,
    color: 'var(--text-primary)',
    lineHeight: 1.5,
  },
  meta: {
    fontSize: 11,
    color: 'var(--text-muted)',
  },
  terms: {
    display: 'flex',
    gap: 4,
    flexWrap: 'wrap',
  },
  term: {
    fontSize: 10,
    background: 'var(--amber-dim)',
    color: 'var(--amber)',
    padding: '1px 5px',
    borderRadius: 3,
    fontFamily: 'var(--font-mono)',
  },
  mark: {
    background: 'var(--accent-dim)',
    color: 'var(--accent)',
    borderRadius: 2,
    padding: '0 1px',
  },
  deleteBtn: {
    background: 'none',
    border: 'none',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    fontSize: 10,
    padding: '2px 5px',
    borderRadius: 'var(--radius-sm)',
    lineHeight: 1,
    opacity: 0.5,
    transition: 'opacity 0.1s',
  },
};