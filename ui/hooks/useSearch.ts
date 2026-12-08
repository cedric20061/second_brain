// ui/hooks/useSearch.ts
import { useState, useCallback, useRef, useEffect } from 'react';
import { sendMessage } from '../../messaging/messageTypes';
import type { SearchResult } from '../../core/types';

interface SearchState {
  results: SearchResult[];
  loading: boolean;
  error: string | null;
  query: string;
}

export function useSearch() {
  const [state, setState] = useState<SearchState>({
    results: [],
    loading: false,
    error: null,
    query: '',
  });

  // Ref pour éviter les race conditions si l'utilisateur tape vite
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const searchFn = useCallback((query: string) => {
    setState((prev) => ({ ...prev, query }));

    if (debounceTimer.current) clearTimeout(debounceTimer.current);

    if (!query.trim()) {
      setState((prev) => ({ ...prev, results: [], loading: false, error: null }));
      return;
    }

    // Cancel previous request
    if (abortControllerRef.current) abortControllerRef.current.abort();

    abortControllerRef.current = new AbortController();

    debounceTimer.current = setTimeout(async () => {
      if (abortControllerRef.current?.signal.aborted) return;
      setState((prev) => ({ ...prev, loading: true, error: null }));
      try {
        const response = await sendMessage({ type: 'SEARCH', payload: { query, limit: 15 } });
        if (response.type === 'SEARCH_RESULTS') {
          setState((prev) => ({ ...prev, results: response.results, loading: false }));
        } else if (response.type === 'ERROR') {
          setState((prev) => ({ ...prev, error: response.message, loading: false }));
        } else {
          setState((prev) => ({ ...prev, error: 'Réponse inattendue du moteur.', loading: false }));
        }
      } catch (err) {
        if (!abortControllerRef.current?.signal.aborted) {
          setState((prev) => ({ ...prev, error: 'Connexion au moteur impossible.', loading: false }));
        }
      }
    }, 280); // debounce 280ms — assez réactif, pas trop de requêtes
  }, []);

  const clear = useCallback(() => {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    setState({ results: [], loading: false, error: null, query: '' });
  }, []);

  // Retire immédiatement la page supprimée des résultats de recherche
  useEffect(() => {
    const handlePageDeleted = (event: Event) => {
      const id = (event as CustomEvent<{ id?: number }>).detail?.id;
      if (typeof id === 'number') {
        setState((prev) => ({
          ...prev,
          results: prev.results.filter((r) => r.id !== id),
        }));
      } else if (state.query) {
        searchFn(state.query);
      }
    };
    window.addEventListener('sb-page-deleted', handlePageDeleted);
    return () => window.removeEventListener('sb-page-deleted', handlePageDeleted);
  }, [state.query, searchFn]);

  return { ...state, search: searchFn, clear };
}