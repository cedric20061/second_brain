// mobile/src/lib/useRememberStore.ts
// Store React hors-ligne d'abord (cache localStorage + file dirty + sync incrémentale Supabase).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeNextReview,
  type CardSource,
  type MobileCard,
  type ReviewRating,
} from './sm2';
import {
  consumeAuthHashFromUrl,
  getValidSession,
  loadSavedSession,
  pullCardsFromCloud,
  pushCardsToCloud,
  signInWithPassword,
  signOut,
  signUpWithPassword,
  type AuthSession,
} from './api';

interface LocalCacheData {
  cards: MobileCard[];
  lastSyncedAt: string | null;
}

function cacheKey(userId: string): string {
  return `sb_mobile_cards_${userId}`;
}

function readLocalCache(userId: string): LocalCacheData {
  try {
    const raw = localStorage.getItem(cacheKey(userId));
    if (!raw) return { cards: [], lastSyncedAt: null };
    const parsed = JSON.parse(raw) as Partial<LocalCacheData>;
    return {
      cards: Array.isArray(parsed.cards) ? parsed.cards : [],
      lastSyncedAt: parsed.lastSyncedAt ?? null,
    };
  } catch {
    return { cards: [], lastSyncedAt: null };
  }
}

function writeLocalCache(userId: string, data: LocalCacheData): void {
  localStorage.setItem(cacheKey(userId), JSON.stringify(data));
}

export function useRememberStore() {
  const [session, setSession] = useState<AuthSession | null>(() => loadSavedSession());
  const [allCards, setAllCards] = useState<MobileCard[]>(() => {
    const s = loadSavedSession();
    return s ? readLocalCache(s.userId).cards : [];
  });
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => {
    const s = loadSavedSession();
    return s ? readLocalCache(s.userId).lastSyncedAt : null;
  });
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [authBanner, setAuthBanner] = useState<string | null>(null);

  const cardsRef = useRef(allCards);
  cardsRef.current = allCards;
  const cursorRef = useRef(lastSyncedAt);
  cursorRef.current = lastSyncedAt;
  const syncLockRef = useRef(false);

  const persistState = useCallback(
    (userId: string, nextCards: MobileCard[], nextCursor: string | null) => {
      cardsRef.current = nextCards;
      cursorRef.current = nextCursor;
      setAllCards(nextCards);
      setLastSyncedAt(nextCursor);
      writeLocalCache(userId, { cards: nextCards, lastSyncedAt: nextCursor });
    },
    [],
  );

  const syncNow = useCallback(async () => {
    if (syncLockRef.current) return;
    const valid = await getValidSession();
    if (!valid) {
      setSession(null);
      return;
    }
    setSession(valid);
    syncLockRef.current = true;
    setSyncing(true);
    setSyncError(null);

    try {
      let working = [...cardsRef.current];
      let newestCursor = cursorRef.current;

      // 1. Push des modifications locales en attente
      const dirty = working.filter((c) => c.dirty);
      if (dirty.length > 0) {
        const pushed = await pushCardsToCloud(valid, dirty);
        const pushedMap = new Map(pushed.map((p) => [p.sync_id, p]));

        working = working
          .filter((c) => !(c.deleted && pushedMap.has(c.syncId)))
          .map((c) => {
            const p = pushedMap.get(c.syncId);
            if (!p) return c;
            if (!newestCursor || p.updated_at > newestCursor) {
              newestCursor = p.updated_at;
            }
            return { ...c, updatedAt: p.updated_at, dirty: false };
          });
      }

      // 2. Pull des modifications distantes depuis le dernier curseur
      const remote = await pullCardsFromCloud(valid, cursorRef.current);
      if (remote.length > 0) {
        const byId = new Map(working.map((c) => [c.syncId, c]));

        for (const r of remote) {
          if (!newestCursor || r.updatedAt > newestCursor) {
            newestCursor = r.updatedAt;
          }
          if (r.deleted) {
            byId.delete(r.syncId);
            continue;
          }
          const local = byId.get(r.syncId);
          if (!local || !local.dirty || new Date(r.updatedAt) >= new Date(local.updatedAt)) {
            byId.set(r.syncId, { ...r, dirty: false, deleted: false });
          }
        }
        working = [...byId.values()];
      }

      working.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
      persistState(valid.userId, working, newestCursor);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Hors-ligne — modifications gardées en local');
    } finally {
      syncLockRef.current = false;
      setSyncing(false);
    }
  }, [persistState]);

  // Vérifie un éventuel hash de confirmation email au démarrage, puis lance une sync
  useEffect(() => {
    consumeAuthHashFromUrl()
      .then((confirmed) => {
        if (confirmed) {
          setSession(confirmed.session);
          setAuthBanner(confirmed.message);
          const cached = readLocalCache(confirmed.session.userId);
          setAllCards(cached.cards);
          setLastSyncedAt(cached.lastSyncedAt);
        }
      })
      .finally(() => {
        if (loadSavedSession()) {
          syncNow();
        }
      });
  }, [syncNow]);

  // Re-synchronise au retour en ligne ou au retour au premier plan sur téléphone
  useEffect(() => {
    const onOnline = () => syncNow();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && loadSavedSession()) {
        syncNow();
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [syncNow]);

  const login = useCallback(
    async (email: string, password: string) => {
      const nextSession = await signInWithPassword(email, password);
      setSession(nextSession);
      const cached = readLocalCache(nextSession.userId);
      persistState(nextSession.userId, cached.cards, cached.lastSyncedAt);
      await syncNow();
    },
    [persistState, syncNow],
  );

  const register = useCallback(
    async (email: string, password: string): Promise<string> => {
      const { session: nextSession, notice } = await signUpWithPassword(email, password);
      if (nextSession) {
        setSession(nextSession);
        persistState(nextSession.userId, [], null);
        await syncNow();
      }
      return notice;
    },
    [persistState, syncNow],
  );

  const logout = useCallback(async () => {
    await signOut();
    setSession(null);
    setAllCards([]);
    setLastSyncedAt(null);
  }, []);

  const createCard = useCallback(
    async (input: {
      content: string;
      note?: string | null;
      pageTitle?: string | null;
      pageUrl?: string | null;
      source?: CardSource;
    }) => {
      if (!session) return null;
      const nowIso = new Date().toISOString();
      const card: MobileCard = {
        syncId: crypto.randomUUID(),
        content: input.content.trim(),
        note: input.note?.trim() || null,
        source: input.source ?? 'manual',
        pageTitle: input.pageTitle?.trim() || null,
        pageUrl: input.pageUrl?.trim() || null,
        createdAt: nowIso,
        dueAt: nowIso,
        updatedAt: nowIso,
        interval: 0,
        ease: 2.5,
        reps: 0,
        dirty: true,
        deleted: false,
      };

      const next = [card, ...cardsRef.current];
      persistState(session.userId, next, cursorRef.current);
      syncNow();
      return card;
    },
    [persistState, session, syncNow],
  );

  const updateCard = useCallback(
    async (syncId: string, patch: { content: string; note?: string | null }) => {
      if (!session) return;
      const nowIso = new Date().toISOString();
      const next = cardsRef.current.map((c) =>
        c.syncId === syncId
          ? {
              ...c,
              content: patch.content.trim(),
              note: patch.note?.trim() || null,
              updatedAt: nowIso,
              dirty: true,
            }
          : c,
      );
      persistState(session.userId, next, cursorRef.current);
      syncNow();
    },
    [persistState, session, syncNow],
  );

  const reviewCard = useCallback(
    async (syncId: string, rating: ReviewRating) => {
      if (!session) return;
      const nowIso = new Date().toISOString();
      const next = cardsRef.current.map((c) => {
        if (c.syncId !== syncId) return c;
        const sm2 = computeNextReview(
          { interval: c.interval, ease: c.ease, reps: c.reps },
          rating,
        );
        return {
          ...c,
          interval: sm2.interval,
          ease: sm2.ease,
          reps: sm2.reps,
          dueAt: sm2.dueAtIso,
          updatedAt: nowIso,
          dirty: true,
        };
      });
      persistState(session.userId, next, cursorRef.current);
      syncNow();
    },
    [persistState, session, syncNow],
  );

  const deleteCard = useCallback(
    async (syncId: string) => {
      if (!session) return;
      const nowIso = new Date().toISOString();
      const next = cardsRef.current.map((c) =>
        c.syncId === syncId ? { ...c, deleted: true, updatedAt: nowIso, dirty: true } : c,
      );
      persistState(session.userId, next, cursorRef.current);
      syncNow();
    },
    [persistState, session, syncNow],
  );

  const visibleCards = useMemo(
    () => allCards.filter((c) => !c.deleted),
    [allCards],
  );

  const dueCards = useMemo(() => {
    const now = Date.now();
    return visibleCards
      .filter((c) => new Date(c.dueAt).getTime() <= now)
      .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
  }, [visibleCards]);

  const pendingCount = useMemo(
    () => allCards.filter((c) => c.dirty).length,
    [allCards],
  );

  return {
    session,
    cards: visibleCards,
    dueCards,
    pendingCount,
    syncing,
    syncError,
    lastSyncedAt,
    authBanner,
    clearAuthBanner: () => setAuthBanner(null),
    syncNow,
    login,
    register,
    logout,
    createCard,
    updateCard,
    reviewCard,
    deleteCard,
  };
}
