// ui/components/RememberView.tsx
import { useState, useMemo } from 'react';
import type { CardSource, CreateCardInput, RememberCard } from '../../storage/cardsRepository';
import type { SyncStatus } from '../../storage/supabaseSync';
import type { ReviewRating } from '../../core/remember/sm2';

interface RememberViewProps {
  cards: RememberCard[];
  loading: boolean;
  syncStatus?: SyncStatus | null;
  syncing?: boolean;
  onSyncNow?: () => Promise<void>;
  onCreate: (input: CreateCardInput) => Promise<RememberCard | null>;
  onUpdate: (id: number, content: string, note?: string | null) => Promise<RememberCard | null>;
  onReview: (id: number, rating: ReviewRating) => Promise<RememberCard | null>;
  onDelete: (id: number) => Promise<void>;
}

type SubView = 'review' | 'all';

const SOURCE_LABELS: Record<CardSource, string> = {
  highlight: 'surlignage',
  summary: 'résumé',
  manual: 'manuel',
};

export function RememberView({
  cards,
  loading,
  syncStatus,
  syncing = false,
  onSyncNow,
  onCreate,
  onUpdate,
  onReview,
  onDelete,
}: RememberViewProps) {
  const [subView, setSubView] = useState<SubView>('review');
  const [showNewForm, setShowNewForm] = useState(false);
  const [newContent, setNewContent] = useState('');
  const [newNote, setNewNote] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editNote, setEditNote] = useState('');
  const [busy, setBusy] = useState(false);

  const dueCards = useMemo(() => {
    const now = Date.now();
    return cards
      .filter((c) => c.dueAt <= now)
      .sort((a, b) => a.dueAt - b.dueAt);
  }, [cards]);

  const currentDue = dueCards[0] ?? null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContent.trim() || busy) return;
    setBusy(true);
    await onCreate({
      content: newContent.trim(),
      note: newNote.trim() || null,
      source: 'manual',
    });
    setNewContent('');
    setNewNote('');
    setShowNewForm(false);
    setBusy(false);
  };

  const startEdit = (card: RememberCard) => {
    setEditingId(card.id);
    setEditContent(card.content);
    setEditNote(card.note ?? '');
  };

  const handleSaveEdit = async (id: number) => {
    if (!editContent.trim() || busy) return;
    setBusy(true);
    await onUpdate(id, editContent.trim(), editNote.trim() || null);
    setEditingId(null);
    setBusy(false);
  };

  const handleReview = async (id: number, rating: ReviewRating) => {
    if (busy) return;
    setBusy(true);
    await onReview(id, rating);
    setBusy(false);
  };

  return (
    <div style={s.shell}>
      {/* Barre de sous-onglets + bouton création */}
      <div style={s.subHeader}>
        <div style={s.pills}>
          <button
            type="button"
            onClick={() => setSubView('review')}
            style={{
              ...s.pill,
              ...(subView === 'review' ? s.pillActive : {}),
            }}
          >
            À réviser ({dueCards.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('all')}
            style={{
              ...s.pill,
              ...(subView === 'all' ? s.pillActive : {}),
            }}
          >
            Toutes ({cards.length})
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {syncStatus?.connected && onSyncNow && (
            <button
              type="button"
              onClick={onSyncNow}
              disabled={syncing}
              style={{
                ...s.syncBtn,
                color: syncStatus.lastError ? 'var(--error)' : 'var(--text-secondary)',
              }}
              title={
                syncStatus.lastError
                  ? `Erreur sync : ${syncStatus.lastError}`
                  : `Synchronisé (${syncStatus.email}) — cliquer pour synchroniser`
              }
            >
              {syncing ? '↻ …' : syncStatus.pendingCount > 0 ? `↻ ${syncStatus.pendingCount}` : '↻'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowNewForm((v) => !v)}
            style={s.addBtn}
            title="Créer une carte manuellement"
          >
            {showNewForm ? 'Annuler' : '+ Carte'}
          </button>
        </div>
      </div>

      {/* Formulaire de création manuelle */}
      {showNewForm && (
        <form onSubmit={handleCreate} style={s.form}>
          <textarea
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            placeholder="Connaissance, concept, commande ou citation à retenir…"
            rows={3}
            style={s.textarea}
            autoFocus
          />
          <input
            type="text"
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            placeholder="Note ou contexte (optionnel)"
            style={s.input}
          />
          <div style={s.formActions}>
            <button type="submit" disabled={busy || !newContent.trim()} style={s.primaryBtn}>
              Enregistrer la carte
            </button>
          </div>
        </form>
      )}

      <div style={s.scroll}>
        {loading && cards.length === 0 && (
          <p style={s.centerHint}>Chargement des cartes…</p>
        )}

        {/* ── Mode Révision ── */}
        {subView === 'review' && !loading && (
          currentDue ? (
            <div style={s.reviewWrap}>
              <div style={s.reviewCard}>
                <div style={s.cardMeta}>
                  <span style={s.sourceBadge}>{SOURCE_LABELS[currentDue.source]}</span>
                  <span style={s.repsMeta}>
                    {currentDue.reps === 0
                      ? 'Nouvelle carte'
                      : `${currentDue.reps} révision${currentDue.reps > 1 ? 's' : ''}`}
                  </span>
                </div>

                <p style={s.reviewContent}>{currentDue.content}</p>

                {currentDue.note && (
                  <p style={s.reviewNote}>{currentDue.note}</p>
                )}

                {currentDue.pageUrl && (
                  <a
                    href={currentDue.pageUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={s.sourceLink}
                  >
                    ↗ {currentDue.pageTitle || safeDomain(currentDue.pageUrl)}
                  </a>
                )}
              </div>

              <div style={s.ratingRow}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleReview(currentDue.id, 'forgot')}
                  style={{ ...s.ratingBtn, ...s.ratingForgot }}
                >
                  <span>J’avais oublié</span>
                  <span style={s.ratingHint}>12 h</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleReview(currentDue.id, 'good')}
                  style={{ ...s.ratingBtn, ...s.ratingGood }}
                >
                  <span>Je savais</span>
                  <span style={s.ratingHint}>{nextGoodHint(currentDue)}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleReview(currentDue.id, 'easy')}
                  style={{ ...s.ratingBtn, ...s.ratingEasy }}
                >
                  <span>Facile</span>
                  <span style={s.ratingHint}>{nextEasyHint(currentDue)}</span>
                </button>
              </div>
            </div>
          ) : (
            <div style={s.empty}>
              <div style={s.emptyIcon}>✦</div>
              <p style={s.emptyTitle}>
                {cards.length === 0 ? 'Aucune carte Remember' : 'Tout est révisé !'}
              </p>
              <p style={s.emptyHint}>
                {cards.length === 0
                  ? 'Surligne du texte sur n’importe quelle page puis clic droit « Retenir ceci », ou crée une carte depuis un résumé.'
                  : 'Reviens plus tard ou consulte toutes tes cartes.'}
              </p>
            </div>
          )
        )}

        {/* ── Liste complète des cartes ── */}
        {subView === 'all' && !loading && (
          cards.length === 0 ? (
            <div style={s.empty}>
              <div style={s.emptyIcon}>✦</div>
              <p style={s.emptyTitle}>Aucune carte pour le moment</p>
              <p style={s.emptyHint}>
                Surligne un passage sur une page web → clic droit « Retenir ceci ».
              </p>
            </div>
          ) : (
            <div style={s.list}>
              {cards.map((card) => {
                const isEditing = editingId === card.id;
                return (
                  <div key={card.id} style={s.listItem}>
                    {isEditing ? (
                      <div style={s.editBox}>
                        <textarea
                          value={editContent}
                          onChange={(e) => setEditContent(e.target.value)}
                          rows={3}
                          style={s.textarea}
                        />
                        <input
                          type="text"
                          value={editNote}
                          onChange={(e) => setEditNote(e.target.value)}
                          placeholder="Note (optionnel)"
                          style={s.input}
                        />
                        <div style={s.formActions}>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            style={s.secondaryBtn}
                          >
                            Annuler
                          </button>
                          <button
                            type="button"
                            disabled={busy || !editContent.trim()}
                            onClick={() => handleSaveEdit(card.id)}
                            style={s.primaryBtn}
                          >
                            Enregistrer
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div style={s.cardMeta}>
                          <span style={s.sourceBadge}>{SOURCE_LABELS[card.source]}</span>
                          <span style={s.dueBadge}>{formatDue(card.dueAt)}</span>
                          <div style={s.cardActions}>
                            <button
                              type="button"
                              onClick={() => startEdit(card)}
                              style={s.iconBtn}
                              title="Modifier"
                            >
                              ✎
                            </button>
                            <button
                              type="button"
                              onClick={() => onDelete(card.id)}
                              style={s.iconBtn}
                              title="Supprimer"
                            >
                              ✕
                            </button>
                          </div>
                        </div>
                        <p style={s.itemContent}>{card.content}</p>
                        {card.note && <p style={s.itemNote}>{card.note}</p>}
                        {card.pageUrl && (
                          <a
                            href={card.pageUrl}
                            target="_blank"
                            rel="noreferrer"
                            style={s.sourceLink}
                          >
                            ↗ {card.pageTitle || safeDomain(card.pageUrl)}
                          </a>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )
        )}
      </div>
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

function formatDue(dueAt: number): string {
  const diff = dueAt - Date.now();
  if (diff <= 0) return 'À réviser';
  const hours = Math.round(diff / 3_600_000);
  if (hours < 24) return `Dans ${Math.max(1, hours)} h`;
  const days = Math.round(diff / 86_400_000);
  return `Dans ${days} j`;
}

function safeDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

const s: Record<string, React.CSSProperties> = {
  shell: { flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  subHeader: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: '8px 12px', borderBottom: '1px solid var(--border)', gap: 8,
  },
  pills: { display: 'flex', gap: 4 },
  pill: {
    background: 'none', border: '1px solid transparent', color: 'var(--text-muted)',
    fontSize: 11, padding: '4px 8px', borderRadius: 'var(--radius-sm)',
    cursor: 'pointer', fontFamily: 'var(--font-ui)',
  },
  pillActive: {
    background: 'var(--bg-surface)', borderColor: 'var(--border)', color: 'var(--text-primary)',
  },
  addBtn: {
    background: 'var(--accent)', color: '#fff', border: 'none',
    fontSize: 11, fontWeight: 500, padding: '4px 10px',
    borderRadius: 'var(--radius-sm)', cursor: 'pointer', fontFamily: 'var(--font-ui)',
  },
  syncBtn: {
    background: 'var(--bg-surface)', border: '1px solid var(--border)',
    fontSize: 11, padding: '4px 7px', borderRadius: 'var(--radius-sm)',
    cursor: 'pointer', fontFamily: 'var(--font-mono)',
  },
  form: {
    padding: '10px 12px', borderBottom: '1px solid var(--border)',
    background: 'var(--bg-surface)', display: 'flex', flexDirection: 'column', gap: 8,
  },
  textarea: {
    width: '100%', background: 'var(--bg-base)', border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm)', color: 'var(--text-primary)',
    padding: '8px 10px', fontSize: 12, fontFamily: 'var(--font-ui)',
    resize: 'vertical', outline: 'none', lineHeight: 1.45,
  },
  input: {
    width: '100%', background: 'var(--bg-base)', border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm)', color: 'var(--text-primary)',
    padding: '6px 10px', fontSize: 12, fontFamily: 'var(--font-ui)', outline: 'none',
  },
  formActions: { display: 'flex', justifyContent: 'flex-end', gap: 6 },
  primaryBtn: {
    background: 'var(--accent)', color: '#fff', border: 'none',
    fontSize: 11, fontWeight: 500, padding: '5px 12px',
    borderRadius: 'var(--radius-sm)', cursor: 'pointer', fontFamily: 'var(--font-ui)',
  },
  secondaryBtn: {
    background: 'none', color: 'var(--text-secondary)', border: '1px solid var(--border)',
    fontSize: 11, padding: '5px 10px', borderRadius: 'var(--radius-sm)',
    cursor: 'pointer', fontFamily: 'var(--font-ui)',
  },
  scroll: { flex: 1, overflowY: 'auto' },
  centerHint: { padding: 24, textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' },
  reviewWrap: { padding: 14, display: 'flex', flexDirection: 'column', gap: 12 },
  reviewCard: {
    background: 'var(--bg-surface)', border: '1px solid var(--border)',
    borderRadius: 'var(--radius-md)', padding: 14,
    display: 'flex', flexDirection: 'column', gap: 10,
  },
  reviewContent: {
    fontSize: 13, color: 'var(--text-primary)', lineHeight: 1.55, whiteSpace: 'pre-wrap',
  },
  reviewNote: {
    fontSize: 12, color: 'var(--text-secondary)',
    borderLeft: '2px solid var(--accent)', paddingLeft: 8, lineHeight: 1.45,
  },
  ratingRow: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 },
  ratingBtn: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2,
    padding: '8px 6px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)',
    background: 'var(--bg-surface)', cursor: 'pointer', fontSize: 11, fontWeight: 500,
    fontFamily: 'var(--font-ui)',
  },
  ratingForgot: { borderColor: 'rgba(248, 81, 73, 0.4)', color: 'var(--error)' },
  ratingGood: { borderColor: 'rgba(124, 106, 247, 0.5)', color: 'var(--accent)' },
  ratingEasy: { borderColor: 'rgba(63, 185, 80, 0.4)', color: 'var(--success)' },
  ratingHint: { fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' },
  list: { display: 'flex', flexDirection: 'column' },
  listItem: {
    padding: '10px 14px', borderBottom: '1px solid var(--border-subtle)',
    display: 'flex', flexDirection: 'column', gap: 6,
  },
  editBox: { display: 'flex', flexDirection: 'column', gap: 6 },
  cardMeta: { display: 'flex', alignItems: 'center', gap: 6 },
  sourceBadge: {
    fontSize: 9, textTransform: 'uppercase', letterSpacing: '0.04em',
    color: 'var(--accent)', background: 'var(--accent-dim)',
    padding: '1px 5px', borderRadius: 3, fontFamily: 'var(--font-mono)',
  },
  repsMeta: { fontSize: 10, color: 'var(--text-muted)', marginLeft: 'auto' },
  dueBadge: { fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' },
  cardActions: { marginLeft: 'auto', display: 'flex', gap: 2 },
  iconBtn: {
    background: 'none', border: 'none', color: 'var(--text-muted)',
    cursor: 'pointer', fontSize: 11, padding: '2px 5px', borderRadius: 3,
  },
  itemContent: { fontSize: 12, color: 'var(--text-primary)', lineHeight: 1.5, whiteSpace: 'pre-wrap' },
  itemNote: { fontSize: 11, color: 'var(--text-secondary)', fontStyle: 'italic' },
  sourceLink: {
    fontSize: 11, color: 'var(--text-muted)', textDecoration: 'none',
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block',
  },
  empty: {
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    justifyContent: 'center', padding: '44px 20px', textAlign: 'center', gap: 6,
  },
  emptyIcon: { fontSize: 24, opacity: 0.35, color: 'var(--accent)', marginBottom: 4 },
  emptyTitle: { fontSize: 13, color: 'var(--text-secondary)', fontWeight: 500 },
  emptyHint: { fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.55, maxWidth: 240 },
};
