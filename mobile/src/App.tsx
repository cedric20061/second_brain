// mobile/src/App.tsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  formatDueRelative,
  nextEasyHint,
  nextGoodHint,
  type CardSource,
  type MobileCard,
  type ReviewRating,
} from './lib/sm2';
import {
  DEFAULT_CLOUD_REMINDERS,
  fetchCloudReminderSettings,
  isConfigured,
  saveCloudReminderSettings,
  sendMobileTestPush,
  type CloudReminderSettings,
} from './lib/api';
import {
  disablePushOnThisDevice,
  enablePushOnThisDevice,
  inspectDevicePushState,
  type DevicePushState,
} from './lib/push';
import { useRememberStore } from './lib/useRememberStore';

type Tab = 'review' | 'cards' | 'settings';

const SOURCE_LABELS: Record<CardSource, string> = {
  highlight: 'surlignage',
  summary: 'résumé',
  manual: 'manuel',
};

export default function App({ onNavigateHome }: { onNavigateHome?: () => void } = {}) {
  const store = useRememberStore();
  const [tab, setTab] = useState<Tab>('review');
  const [focusedCardId, setFocusedCardId] = useState<string | null>(null);
  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  const [quickToast, setQuickToast] = useState<string | null>(null);

  // Création / partage (Web Share Target Android ou bouton + Nouvelle carte)
  const [showComposer, setShowComposer] = useState(false);
  const [draftContent, setDraftContent] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [draftUrl, setDraftUrl] = useState('');
  const [draftTitle, setDraftTitle] = useState('');

  const showToast = useCallback((msg: string) => {
    setQuickToast(msg);
    window.setTimeout(() => setQuickToast(null), 2800);
  }, []);

  // Gestion des paramètres URL au lancement : notification (?card=...&quick=...) ou partage (?shared_text=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const cardId = params.get('card');
    const quick = params.get('quick');
    const sharedText = params.get('shared_text');
    const sharedUrl = params.get('shared_url');
    const sharedTitle = params.get('shared_title');

    if (cardId || sharedText || sharedUrl) {
      window.history.replaceState(null, '', window.location.pathname);
    }

    if (cardId) {
      setTab('review');
      if ((quick === 'good' || quick === 'forgot') && store.session) {
        store.reviewCard(cardId, quick);
        showToast(quick === 'good' ? '✓ Carte marquée révisée' : '↺ Reprogrammée dans 12 h');
      } else {
        setFocusedCardId(cardId);
      }
    } else if (sharedText || sharedUrl) {
      setTab('cards');
      setShowComposer(true);
      setDraftContent((sharedText || sharedTitle || '').trim());
      setDraftUrl((sharedUrl || '').trim());
      setDraftTitle((sharedTitle || '').trim());
    }
  }, [showToast, store.reviewCard, store.session]);

  // Écoute les clics de notification reçus pendant que la PWA est déjà ouverte
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const handler = (event: MessageEvent) => {
      if (event.data?.type !== 'SB_NOTIFICATION_OPEN') return;
      const { syncId, quickRating } = event.data as {
        syncId: string | null;
        quickRating: 'good' | 'forgot' | null;
      };
      setTab('review');
      if (syncId && quickRating) {
        store.reviewCard(syncId, quickRating);
        showToast(quickRating === 'good' ? '✓ Carte marquée révisée' : '↺ Reprogrammée dans 12 h');
      } else if (syncId) {
        setFocusedCardId(syncId);
      }
    };
    navigator.serviceWorker.addEventListener('message', handler);
    return () => navigator.serviceWorker.removeEventListener('message', handler);
  }, [showToast, store.reviewCard]);

  if (!store.session) {
    return (
      <AuthScreen
        onLogin={store.login}
        onRegister={store.register}
        banner={store.authBanner}
        onNavigateHome={onNavigateHome}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="top-header">
        <span
          className="brand"
          onClick={onNavigateHome}
          style={onNavigateHome ? { cursor: 'pointer' } : undefined}
          title={onNavigateHome ? 'Retour à la présentation Second Brain' : undefined}
        >
          <img
            src="/icons/icon-192.png"
            alt=""
            style={{ width: 20, height: 20, borderRadius: 5 }}
          />
          <span>Second Brain</span>
        </span>
        <button
          type="button"
          className="sync-pill"
          onClick={store.syncNow}
          disabled={store.syncing}
          title={store.syncError || 'Synchroniser avec le cloud et Chrome'}
          style={{
            color: store.syncError ? 'var(--error)' : 'var(--text-secondary)',
          }}
        >
          {store.syncing
            ? '↻ Sync…'
            : store.pendingCount > 0
              ? `↻ ${store.pendingCount} local`
              : '↻ À jour'}
        </button>
      </header>

      <main className="main-scroll">
        {store.authBanner && (
          <div className="banner banner-success" onClick={store.clearAuthBanner}>
            {store.authBanner}
          </div>
        )}
        {quickToast && <div className="banner banner-info">{quickToast}</div>}
        {store.syncError && <div className="banner banner-error">{store.syncError}</div>}

        {tab === 'review' && (
          <ReviewTab
            cards={store.cards}
            dueCards={store.dueCards}
            focusedCardId={focusedCardId}
            skippedIds={skippedIds}
            onClearFocus={() => setFocusedCardId(null)}
            onSkip={(id) => setSkippedIds((prev) => [...prev, id])}
            onResetSkips={() => setSkippedIds([])}
            onReview={async (id, rating) => {
              await store.reviewCard(id, rating);
              if (focusedCardId === id) setFocusedCardId(null);
            }}
            onOpenCreate={() => {
              setTab('cards');
              setShowComposer(true);
            }}
          />
        )}

        {tab === 'cards' && (
          <CardsTab
            cards={store.cards}
            showComposer={showComposer}
            draftContent={draftContent}
            draftNote={draftNote}
            draftUrl={draftUrl}
            draftTitle={draftTitle}
            onToggleComposer={setShowComposer}
            onChangeDraftContent={setDraftContent}
            onChangeDraftNote={setDraftNote}
            onChangeDraftUrl={setDraftUrl}
            onChangeDraftTitle={setDraftTitle}
            onCreate={async () => {
              if (!draftContent.trim()) return;
              await store.createCard({
                content: draftContent,
                note: draftNote,
                pageUrl: draftUrl,
                pageTitle: draftTitle,
                source: 'manual',
              });
              setDraftContent('');
              setDraftNote('');
              setDraftUrl('');
              setDraftTitle('');
              setShowComposer(false);
              showToast('✦ Carte ajoutée et synchronisée');
            }}
            onUpdate={store.updateCard}
            onDelete={store.deleteCard}
          />
        )}

        {tab === 'settings' && (
          <SettingsTab
            email={store.session.email}
            lastSyncedAt={store.lastSyncedAt}
            onSyncNow={store.syncNow}
            onLogout={store.logout}
          />
        )}
      </main>

      <nav className="bottom-nav">
        <button
          type="button"
          className={`nav-btn ${tab === 'review' ? 'active' : ''}`}
          onClick={() => setTab('review')}
        >
          <span className="nav-icon">✦</span>
          <span>Réviser</span>
          {store.dueCards.length > 0 && (
            <span className="nav-badge">{store.dueCards.length}</span>
          )}
        </button>

        <button
          type="button"
          className={`nav-btn ${tab === 'cards' ? 'active' : ''}`}
          onClick={() => setTab('cards')}
        >
          <span className="nav-icon">▤</span>
          <span>Cartes ({store.cards.length})</span>
        </button>

        <button
          type="button"
          className={`nav-btn ${tab === 'settings' ? 'active' : ''}`}
          onClick={() => setTab('settings')}
        >
          <span className="nav-icon">⚙</span>
          <span>Rappels</span>
        </button>
      </nav>
    </div>
  );
}

// ── Écran de connexion / création de compte ────────────────────────────────

function AuthScreen({
  onLogin,
  onRegister,
  banner,
  onNavigateHome,
}: {
  onLogin: (email: string, password: string) => Promise<void>;
  onRegister: (email: string, password: string) => Promise<string>;
  banner: string | null;
  onNavigateHome?: () => void;
}) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; isError?: boolean } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (mode === 'signin') {
        await onLogin(email, password);
      } else {
        const notice = await onRegister(email, password);
        setFeedback({ text: notice, isError: false });
      }
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Erreur de connexion',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app-shell" style={{ justifyContent: 'center', padding: 20 }}>
      <div className="surface-card">
        <div style={{ textAlign: 'center', padding: '6px 0' }}>
          <img
            src="/icons/icon-192.png"
            alt="Second Brain"
            style={{ width: 46, height: 46, borderRadius: 11, marginBottom: 8 }}
          />
          <h1 style={{ fontSize: 19, fontWeight: 600 }}>Second Brain — Remember</h1>
          <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 4 }}>
            Révise tes connaissances, ajoute des cartes à la volée et reçois des rappels aléatoires.
          </p>
        </div>

        {!isConfigured() && (
          <div className="banner banner-error">
            Configuration VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY manquante.
          </div>
        )}
        {banner && <div className="banner banner-success">{banner}</div>}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setMode('signin');
              setFeedback(null);
            }}
            style={{
              borderColor: mode === 'signin' ? 'var(--accent)' : 'var(--border)',
              color: mode === 'signin' ? 'var(--text-primary)' : 'var(--text-muted)',
            }}
          >
            Se connecter
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setMode('signup');
              setFeedback(null);
            }}
            style={{
              borderColor: mode === 'signup' ? 'var(--accent)' : 'var(--border)',
              color: mode === 'signup' ? 'var(--text-primary)' : 'var(--text-muted)',
            }}
          >
            Créer un compte
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <input
            type="email"
            required
            className="input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Adresse email"
            autoComplete="email"
          />
          <input
            type="password"
            required
            minLength={6}
            className="input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Mot de passe (min. 6 caractères)"
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
          />

          {feedback && (
            <div className={`banner ${feedback.isError ? 'banner-error' : 'banner-success'}`}>
              {feedback.text}
            </div>
          )}

          <button type="submit" className="btn-primary" disabled={busy || !isConfigured()}>
            {busy
              ? 'Chargement…'
              : mode === 'signin'
                ? 'Se connecter'
                : 'Créer mon compte'}
          </button>
        </form>

        {onNavigateHome && (
          <button
            type="button"
            onClick={onNavigateHome}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--text-secondary)',
              fontSize: 12,
              cursor: 'pointer',
              paddingTop: 4,
              textAlign: 'center',
            }}
          >
            ← Présentation &amp; guide d’installation Chrome / Mobile
          </button>
        )}
      </div>
    </div>
  );
}

// ── Onglet 1 : Réviser (SM-2) ──────────────────────────────────────────────

function ReviewTab({
  cards,
  dueCards,
  focusedCardId,
  skippedIds,
  onClearFocus,
  onSkip,
  onResetSkips,
  onReview,
  onOpenCreate,
}: {
  cards: MobileCard[];
  dueCards: MobileCard[];
  focusedCardId: string | null;
  skippedIds: string[];
  onClearFocus: () => void;
  onSkip: (syncId: string) => void;
  onResetSkips: () => void;
  onReview: (syncId: string, rating: ReviewRating) => Promise<void>;
  onOpenCreate: () => void;
}) {
  const activeCard = useMemo(() => {
    if (focusedCardId) {
      const found = cards.find((c) => c.syncId === focusedCardId);
      if (found) return found;
    }
    return dueCards.find((c) => !skippedIds.includes(c.syncId)) ?? null;
  }, [cards, dueCards, focusedCardId, skippedIds]);

  if (!activeCard) {
    const hasSkipped = dueCards.length > 0 && skippedIds.length > 0;
    return (
      <div
        className="surface-card"
        style={{ textAlign: 'center', padding: '36px 20px', alignItems: 'center' }}
      >
        <div style={{ fontSize: 30, color: 'var(--accent)', opacity: 0.65 }}>✦</div>
        <h2 style={{ fontSize: 17, fontWeight: 600 }}>
          {cards.length === 0
            ? 'Aucune carte Remember'
            : hasSkipped
              ? 'Cartes mises de côté'
              : 'Tout est révisé !'}
        </h2>
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', maxWidth: 280 }}>
          {cards.length === 0
            ? 'Ajoute une carte ici ou surligne un passage dans Chrome (clic droit « Retenir ceci »).'
            : hasSkipped
              ? `Il reste ${dueCards.length} carte(s) due(s) que tu as passées.`
              : 'Tes prochaines cartes remonteront automatiquement selon ton planning SM-2.'}
        </p>
        <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
          {hasSkipped && (
            <button type="button" className="btn-secondary" onClick={onResetSkips}>
              Reprendre ({dueCards.length})
            </button>
          )}
          <button type="button" className="btn-primary" onClick={onOpenCreate}>
            + Nouvelle carte
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
      <div className="surface-card" style={{ flex: 1, justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="badge">{SOURCE_LABELS[activeCard.source]}</span>
              <span style={{ fontSize: 12, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                {activeCard.reps === 0
                  ? 'Nouvelle'
                  : `${activeCard.reps} rév.`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                if (focusedCardId === activeCard.syncId) onClearFocus();
                onSkip(activeCard.syncId);
              }}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-muted)',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              Passer →
            </button>
          </div>

          <p
            style={{
              fontSize: 17,
              lineHeight: 1.6,
              color: 'var(--text-primary)',
              whiteSpace: 'pre-wrap',
              paddingTop: 4,
            }}
          >
            {activeCard.content}
          </p>

          {activeCard.note && (
            <p
              style={{
                fontSize: 14,
                color: 'var(--text-secondary)',
                borderLeft: '2px solid var(--accent)',
                paddingLeft: 10,
                lineHeight: 1.5,
                whiteSpace: 'pre-wrap',
              }}
            >
              {activeCard.note}
            </p>
          )}
        </div>

        {activeCard.pageUrl && (
          <a
            href={activeCard.pageUrl}
            target="_blank"
            rel="noreferrer"
            style={{
              fontSize: 12,
              color: 'var(--accent)',
              textDecoration: 'none',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              paddingTop: 8,
              borderTop: '1px solid var(--border)',
            }}
          >
            ↗ {activeCard.pageTitle || safeDomain(activeCard.pageUrl)}
          </a>
        )}
      </div>

      <div className="rating-grid">
        <button
          type="button"
          className="rating-btn forgot"
          onClick={() => onReview(activeCard.syncId, 'forgot')}
        >
          <span>Oublié</span>
          <span className="rating-hint">12 h</span>
        </button>
        <button
          type="button"
          className="rating-btn good"
          onClick={() => onReview(activeCard.syncId, 'good')}
        >
          <span>Je savais</span>
          <span className="rating-hint">{nextGoodHint(activeCard)}</span>
        </button>
        <button
          type="button"
          className="rating-btn easy"
          onClick={() => onReview(activeCard.syncId, 'easy')}
        >
          <span>Facile</span>
          <span className="rating-hint">{nextEasyHint(activeCard)}</span>
        </button>
      </div>
    </div>
  );
}

// ── Onglet 2 : Cartes (Création directe + Recherche + Édition) ─────────────

function CardsTab({
  cards,
  showComposer,
  draftContent,
  draftNote,
  draftUrl,
  draftTitle,
  onToggleComposer,
  onChangeDraftContent,
  onChangeDraftNote,
  onChangeDraftUrl,
  onChangeDraftTitle,
  onCreate,
  onUpdate,
  onDelete,
}: {
  cards: MobileCard[];
  showComposer: boolean;
  draftContent: string;
  draftNote: string;
  draftUrl: string;
  draftTitle: string;
  onToggleComposer: (v: boolean) => void;
  onChangeDraftContent: (v: string) => void;
  onChangeDraftNote: (v: string) => void;
  onChangeDraftUrl: (v: string) => void;
  onChangeDraftTitle: (v: string) => void;
  onCreate: () => Promise<void>;
  onUpdate: (syncId: string, patch: { content: string; note?: string | null }) => Promise<void>;
  onDelete: (syncId: string) => Promise<void>;
}) {
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editNote, setEditNote] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cards;
    return cards.filter(
      (c) =>
        c.content.toLowerCase().includes(q) ||
        (c.note && c.note.toLowerCase().includes(q)) ||
        (c.pageTitle && c.pageTitle.toLowerCase().includes(q)),
    );
  }, [cards, search]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          type="search"
          className="input"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filtrer mes cartes…"
          style={{ flex: 1 }}
        />
        <button
          type="button"
          className="btn-primary"
          onClick={() => onToggleComposer(!showComposer)}
          style={{ flexShrink: 0 }}
        >
          {showComposer ? 'Fermer' : '+ Carte'}
        </button>
      </div>

      {showComposer && (
        <form
          className="surface-card"
          onSubmit={(e) => {
            e.preventDefault();
            onCreate();
          }}
        >
          <h3 style={{ fontSize: 14, fontWeight: 600 }}>Nouvelle carte Remember</h3>
          <textarea
            className="textarea"
            required
            value={draftContent}
            onChange={(e) => onChangeDraftContent(e.target.value)}
            placeholder="Concept, définition, commande ou idée à retenir…"
            autoFocus
          />
          <input
            type="text"
            className="input"
            value={draftNote}
            onChange={(e) => onChangeDraftNote(e.target.value)}
            placeholder="Note ou contexte (optionnel)"
          />
          <input
            type="url"
            className="input"
            value={draftUrl}
            onChange={(e) => onChangeDraftUrl(e.target.value)}
            placeholder="Lien source https://… (optionnel)"
          />
          {draftUrl && (
            <input
              type="text"
              className="input"
              value={draftTitle}
              onChange={(e) => onChangeDraftTitle(e.target.value)}
              placeholder="Titre de la source (optionnel)"
            />
          )}
          <button type="submit" className="btn-primary" disabled={!draftContent.trim()}>
            Enregistrer la carte
          </button>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="surface-card" style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
          {cards.length === 0
            ? 'Aucune carte pour le moment. Appuie sur « + Carte » pour en créer une.'
            : 'Aucune carte ne correspond à ta recherche.'}
        </div>
      ) : (
        filtered.map((card) => {
          const isEditing = editingId === card.syncId;
          return (
            <div key={card.syncId} className="surface-card" style={{ padding: 14, gap: 8 }}>
              {isEditing ? (
                <>
                  <textarea
                    className="textarea"
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                  />
                  <input
                    type="text"
                    className="input"
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                    placeholder="Note (optionnel)"
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setEditingId(null)}
                    >
                      Annuler
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={!editContent.trim()}
                      onClick={async () => {
                        await onUpdate(card.syncId, { content: editContent, note: editNote });
                        setEditingId(null);
                      }}
                    >
                      Enregistrer
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="badge">{SOURCE_LABELS[card.source]}</span>
                    <span
                      style={{
                        fontSize: 11,
                        color: 'var(--text-muted)',
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      {formatDueRelative(card.dueAt)}
                    </span>
                    <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(card.syncId);
                          setEditContent(card.content);
                          setEditNote(card.note ?? '');
                        }}
                        style={iconBtnStyle}
                        title="Modifier"
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(card.syncId)}
                        style={iconBtnStyle}
                        title="Supprimer"
                      >
                        ✕
                      </button>
                    </div>
                  </div>

                  <p style={{ fontSize: 14, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
                    {card.content}
                  </p>
                  {card.note && (
                    <p style={{ fontSize: 13, color: 'var(--text-secondary)', fontStyle: 'italic' }}>
                      {card.note}
                    </p>
                  )}
                  {card.pageUrl && (
                    <a
                      href={card.pageUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        fontSize: 12,
                        color: 'var(--text-muted)',
                        textDecoration: 'none',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      ↗ {card.pageTitle || safeDomain(card.pageUrl)}
                    </a>
                  )}
                </>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

// ── Onglet 3 : Notifications Push, Plages horaires & Compte ────────────────

function SettingsTab({
  email,
  lastSyncedAt,
  onSyncNow,
  onLogout,
}: {
  email: string;
  lastSyncedAt: string | null;
  onSyncNow: () => Promise<void>;
  onLogout: () => Promise<void>;
}) {
  const [pushState, setPushState] = useState<DevicePushState | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState<{ text: string; isError?: boolean } | null>(null);

  const [reminders, setReminders] = useState<CloudReminderSettings>(DEFAULT_CLOUD_REMINDERS);
  const [remLoaded, setRemLoaded] = useState(false);
  const [winStart, setWinStart] = useState(19);
  const [winEnd, setWinEnd] = useState(21);
  const [remSaved, setRemSaved] = useState(false);

  useEffect(() => {
    inspectDevicePushState().then(setPushState);
    fetchCloudReminderSettings().then((r) => {
      setReminders(r);
      setRemLoaded(true);
    });
  }, []);

  const updateReminders = async (patch: Partial<CloudReminderSettings>) => {
    const next: CloudReminderSettings = {
      ...reminders,
      ...patch,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || reminders.timezone,
    };
    setReminders(next);
    try {
      await saveCloudReminderSettings(next);
      setRemSaved(true);
      window.setTimeout(() => setRemSaved(false), 1600);
    } catch (err) {
      setPushMsg({
        text: err instanceof Error ? err.message : 'Erreur sauvegarde',
        isError: true,
      });
    }
  };

  const handleToggleDevicePush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setPushMsg(null);
    try {
      if (pushState?.subscribed) {
        const next = await disablePushOnThisDevice();
        setPushState(next);
        setPushMsg({ text: 'Notifications désactivées sur cet appareil.' });
      } else {
        const next = await enablePushOnThisDevice();
        setPushState(next);
        setPushMsg({ text: '✓ Notifications activées sur cet appareil !' });
      }
    } catch (err) {
      setPushMsg({
        text: err instanceof Error ? err.message : 'Impossible d’activer les notifications',
        isError: true,
      });
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestPush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setPushMsg(null);
    try {
      const msg = await sendMobileTestPush();
      setPushMsg({ text: msg });
    } catch (err) {
      setPushMsg({
        text: err instanceof Error ? err.message : 'Échec du test Push',
        isError: true,
      });
    } finally {
      setPushBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* 1. Notifications Push sur ce téléphone */}
      <section className="surface-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ fontSize: 15, fontWeight: 600 }}>Notifications sur cet appareil</h3>
          {pushState && (
            <span
              className="badge"
              style={
                pushState.subscribed
                  ? { background: 'var(--success-dim)', color: 'var(--success)' }
                  : undefined
              }
            >
              {pushState.subscribed ? 'Actives' : 'Inactives'}
            </span>
          )}
        </div>

        <p style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
          Reçois tes cartes Remember dues à des moments aléatoires dans la journée, même PC éteint et
          application fermée.
        </p>

        {pushState?.needsIosInstall && (
          <div className="banner banner-info">
            <strong>iPhone / iPad :</strong> touche l’icône <strong>Partager</strong> de Safari puis{' '}
            <strong>« Sur l’écran d’accueil »</strong>, et rouvre l’application depuis ton écran
            d’accueil pour débloquer les notifications Push.
          </div>
        )}

        {pushMsg && (
          <div className={`banner ${pushMsg.isError ? 'banner-error' : 'banner-success'}`}>
            {pushMsg.text}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={pushState?.subscribed ? 'btn-secondary' : 'btn-primary'}
            disabled={pushBusy || Boolean(pushState?.needsIosInstall)}
            onClick={handleToggleDevicePush}
          >
            {pushBusy
              ? 'Patiente…'
              : pushState?.subscribed
                ? 'Désactiver sur cet appareil'
                : 'Activer les notifications'}
          </button>

          {pushState?.subscribed && (
            <button
              type="button"
              className="btn-secondary"
              disabled={pushBusy}
              onClick={handleTestPush}
            >
              Tester une notification
            </button>
          )}
        </div>

        {pushState?.subscribed && !pushState.isIos && (
          <p style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.45 }}>
            Astuce Android : si ton téléphone retarde les alertes écran éteint, vérifie dans{' '}
            <strong>Paramètres Android → Applications → Remember (et Chrome) → Batterie</strong> que
            l’activité en arrière-plan est réglée sur <strong>Non restreinte</strong>.
          </p>
        )}
      </section>

      {/* 2. Plages horaires & quota */}
      {remLoaded && (
        <section className="surface-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ fontSize: 15, fontWeight: 600 }}>Plages horaires & fréquence</h3>
            {remSaved && (
              <span style={{ fontSize: 12, color: 'var(--success)' }}>✓ Enregistré</span>
            )}
          </div>

          <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 14 }}>Rappels aléatoires actifs</span>
            <input
              type="checkbox"
              checked={reminders.enabled}
              onChange={(e) => updateReminders({ enabled: e.target.checked })}
              style={{ width: 18, height: 18, accentColor: 'var(--accent)' }}
            />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Max / jour</span>
              <input
                type="number"
                min={1}
                max={20}
                className="input"
                value={reminders.maxPerDay}
                onChange={(e) => updateReminders({ maxPerDay: Number(e.target.value) })}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Écart min (min)</span>
              <input
                type="number"
                min={5}
                max={480}
                step={5}
                className="input"
                value={reminders.minGapMinutes}
                onChange={(e) => updateReminders({ minGapMinutes: Number(e.target.value) })}
              />
            </label>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Plages autorisées ({reminders.timezone})
            </span>
            {reminders.windows.map((w, idx) => (
              <div
                key={`${w.startHour}-${w.endHour}`}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  background: 'var(--bg-base)',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '8px 12px',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 13,
                }}
              >
                <span>
                  {String(w.startHour).padStart(2, '0')}h00 → {String(w.endHour).padStart(2, '0')}h00
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updateReminders({
                      windows: reminders.windows.filter((_, i) => i !== idx),
                    })
                  }
                  style={iconBtnStyle}
                >
                  ✕
                </button>
              </div>
            ))}

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
              <input
                type="number"
                min={0}
                max={23}
                className="input"
                value={winStart}
                onChange={(e) => setWinStart(Number(e.target.value))}
                style={{ width: 68 }}
              />
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>h →</span>
              <input
                type="number"
                min={1}
                max={24}
                className="input"
                value={winEnd}
                onChange={(e) => setWinEnd(Number(e.target.value))}
                style={{ width: 68 }}
              />
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>h</span>
              <button
                type="button"
                className="btn-secondary"
                disabled={winEnd <= winStart}
                onClick={() => {
                  if (winEnd <= winStart) return;
                  updateReminders({
                    windows: [...reminders.windows, { startHour: winStart, endHour: winEnd }],
                  });
                }}
                style={{ marginLeft: 'auto' }}
              >
                + Ajouter
              </button>
            </div>
          </div>
        </section>
      )}

      {/* 3. Compte */}
      <section className="surface-card">
        <h3 style={{ fontSize: 15, fontWeight: 600 }}>Compte synchronisé</h3>
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>
          {email}
        </p>
        {lastSyncedAt && (
          <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Dernière sync : {new Date(lastSyncedAt).toLocaleTimeString('fr-FR')}
          </p>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn-secondary" onClick={onSyncNow}>
            ↻ Synchroniser
          </button>
          <button type="button" className="btn-secondary" onClick={onLogout}>
            Se déconnecter
          </button>
        </div>
      </section>
    </div>
  );
}

const iconBtnStyle: React.CSSProperties = {
  background: 'none',
  border: 'none',
  color: 'var(--text-muted)',
  fontSize: 15,
  padding: '4px 6px',
  cursor: 'pointer',
};

function safeDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
