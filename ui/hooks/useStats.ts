// ui/hooks/useStats.ts
import { useState, useEffect, useCallback } from 'react';
import { sendMessage } from '../../messaging/messageTypes';
import type { DashboardStats } from '../../storage/statsRepository';

export function useStats(active: boolean) {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    if (!active || stats) return; // charge une seule fois sauf refresh / suppression
    let cancelled = false;
    setLoading(true);
    sendMessage({ type: 'GET_STATS' }).then((res) => {
      if (cancelled) return;
      if (res.type === 'STATS_DATA') setStats(res.stats);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [active, refreshTick]);

  const refresh = useCallback(() => {
    setStats(null);
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const handlePageDeleted = () => {
      setStats(null);
      setRefreshTick((t) => t + 1);
    };
    window.addEventListener('sb-page-deleted', handlePageDeleted);
    return () => window.removeEventListener('sb-page-deleted', handlePageDeleted);
  }, []);

  return { stats, loading, refresh };
}