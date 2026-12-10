// ui/hooks/useRecent.ts
import { useState, useEffect, useCallback, useRef } from 'react';
import { sendMessage } from '../../messaging/messageTypes';
import type { RecentPage } from '../../storage/pagesRepository';

const DEFAULT_PAGE_SIZE = 50;

export function useRecent(active: boolean, pageSize = DEFAULT_PAGE_SIZE) {
  const [pages, setPages] = useState<RecentPage[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const loadingRef = useRef(false);

  const loadMore = useCallback(async () => {
    if (loadingRef.current || !hasMore) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      const res = await sendMessage({
        type: 'GET_RECENT',
        payload: { limit: pageSize, offset: pages.length },
      });
      if (res.type === 'RECENT_DATA') {
        setPages((prev) => {
          const existingIds = new Set(prev.map((p) => p.id));
          const uniqueNew = res.pages.filter((p) => !existingIds.has(p.id));
          return [...prev, ...uniqueNew];
        });
        setHasMore(res.pages.length === pageSize);
        setLoaded(true);
      }
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [hasMore, pages.length, pageSize]);

  // Retire immédiatement la page supprimée ou met à jour son état d'épinglage
  useEffect(() => {
    const handlePageDeleted = (event: Event) => {
      const id = (event as CustomEvent<{ id?: number }>).detail?.id;
      if (typeof id === 'number') {
        setPages((prev) => prev.filter((p) => p.id !== id));
      }
    };
    const handlePagePinned = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: number; pinned?: boolean }>).detail;
      if (typeof detail?.id === 'number' && typeof detail?.pinned === 'boolean') {
        setPages((prev) =>
          prev.map((p) => (p.id === detail.id ? { ...p, pinned: detail.pinned! } : p)),
        );
      }
    };
    window.addEventListener('sb-page-deleted', handlePageDeleted);
    window.addEventListener('sb-page-pinned', handlePagePinned);
    return () => {
      window.removeEventListener('sb-page-deleted', handlePageDeleted);
      window.removeEventListener('sb-page-pinned', handlePagePinned);
    };
  }, []);

  useEffect(() => {
    if (active && !loaded && !loadingRef.current) {
      loadMore();
    }
  }, [active, loaded, loadMore]);

  return { pages, loading, loaded, hasMore, loadMore };
}