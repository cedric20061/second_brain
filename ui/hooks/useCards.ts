// ui/hooks/useCards.ts
import { useState, useEffect, useCallback } from 'react';
import { sendMessage } from '../../messaging/messageTypes';
import type { CreateCardInput, RememberCard } from '../../storage/cardsRepository';
import type { SyncStatus } from '../../storage/supabaseSync';
import type { ReviewRating } from '../../core/remember/sm2';

export function useCards(active: boolean) {
  const [cards, setCards] = useState<RememberCard[]>([]);
  const [dueCount, setDueCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncing, setSyncing] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [cardsRes, statusRes] = await Promise.all([
        sendMessage({ type: 'GET_CARDS', payload: { filter: 'all' } }),
        sendMessage({ type: 'GET_SYNC_STATUS' }),
      ]);
      if (cardsRes.type === 'CARDS_DATA') {
        setCards(cardsRes.cards);
        setDueCount(cardsRes.dueCount);
      }
      if (statusRes.type === 'SYNC_STATUS_DATA') {
        setSyncStatus(statusRes.status);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const syncNow = useCallback(async () => {
    setSyncing(true);
    try {
      const syncRes = await sendMessage({ type: 'SYNC_CARDS' });
      if (syncRes.type === 'SYNC_STATUS_DATA') {
        setSyncStatus(syncRes.status);
      }
      const cardsRes = await sendMessage({ type: 'GET_CARDS', payload: { filter: 'all' } });
      if (cardsRes.type === 'CARDS_DATA') {
        setCards(cardsRes.cards);
        setDueCount(cardsRes.dueCount);
      }
    } finally {
      setSyncing(false);
    }
  }, []);

  // Charge le compteur au montage (pour le badge de l'onglet) et synchronise à l'activation
  useEffect(() => {
    if (active) {
      refresh().then(() => {
        // Lance un pull/push silencieux si un compte cloud est connecté
        sendMessage({ type: 'GET_SYNC_STATUS' })
          .then((res) => {
            if (res.type === 'SYNC_STATUS_DATA' && res.status.connected) {
              syncNow();
            }
          })
          .catch(() => {});
      });
    } else {
      sendMessage({ type: 'GET_CARDS', payload: { filter: 'due' } }).then((res) => {
        if (res.type === 'CARDS_DATA') setDueCount(res.dueCount);
      });
    }
  }, [active, refresh, syncNow]);

  useEffect(() => {
    const onCardCreated = () => {
      refresh();
    };
    window.addEventListener('sb-card-created', onCardCreated);
    return () => window.removeEventListener('sb-card-created', onCardCreated);
  }, [refresh]);

  const create = useCallback(async (input: CreateCardInput) => {
    const res = await sendMessage({ type: 'CREATE_CARD', payload: input });
    if (res.type === 'CARD_DATA') {
      setCards((prev) => [res.card, ...prev]);
      setDueCount((n) => n + 1);
      return res.card;
    }
    return null;
  }, []);

  const update = useCallback(async (id: number, content: string, note?: string | null) => {
    const res = await sendMessage({ type: 'UPDATE_CARD', payload: { id, content, note } });
    if (res.type === 'CARD_DATA') {
      setCards((prev) => prev.map((c) => (c.id === id ? res.card : c)));
      return res.card;
    }
    return null;
  }, []);

  const review = useCallback(async (id: number, rating: ReviewRating) => {
    const res = await sendMessage({ type: 'REVIEW_CARD', payload: { id, rating } });
    if (res.type === 'CARD_DATA') {
      setCards((prev) => prev.map((c) => (c.id === id ? res.card : c)));
      setDueCount((n) => Math.max(0, n - 1));
      return res.card;
    }
    return null;
  }, []);

  const remove = useCallback(
    async (id: number) => {
      const target = cards.find((c) => c.id === id);
      const res = await sendMessage({ type: 'DELETE_CARD', payload: { id } });
      if (res.type === 'CARD_DELETED') {
        setCards((prev) => prev.filter((c) => c.id !== id));
        if (target && target.dueAt <= Date.now()) {
          setDueCount((n) => Math.max(0, n - 1));
        }
      }
    },
    [cards],
  );

  return {
    cards,
    dueCount,
    loading,
    syncStatus,
    syncing,
    syncNow,
    refresh,
    create,
    update,
    review,
    remove,
  };
}
