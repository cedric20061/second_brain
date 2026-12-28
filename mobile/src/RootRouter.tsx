// mobile/src/RootRouter.tsx
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import App from './App';
import LandingPage from './LandingPage';
import PrivacyPage from './PrivacyPage';
import { isStandalonePwa } from './lib/push';

const STANDALONE_SESSION_KEY = 'sb_standalone_pwa';

function checkStandaloneContext(): boolean {
  if (isStandalonePwa()) {
    try {
      sessionStorage.setItem(STANDALONE_SESSION_KEY, '1');
    } catch {
      // ignore storage errors
    }
    return true;
  }
  try {
    return sessionStorage.getItem(STANDALONE_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function shouldAutoRedirectRootToApp(standalone: boolean): boolean {
  if (window.location.pathname !== '/') return false;
  if (standalone) return true;
  if (window.location.hash.includes('access_token=')) return true;

  const params = new URLSearchParams(window.location.search);
  return Boolean(
    params.get('card') || params.get('shared_text') || params.get('shared_url'),
  );
}

function normalizeRoute(pathname: string): '/' | '/app' | '/privacy' {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/app' || clean.startsWith('/app/')) return '/app';
  if (clean === '/privacy' || clean === '/confidentialite') return '/privacy';
  return '/';
}

function applyAppViewportLock(locked: boolean): void {
  document.documentElement.classList.toggle('sb-app-mode', locked);
}

export default function RootRouter() {
  const [standalone, setStandalone] = useState<boolean>(() => checkStandaloneContext());
  const [route, setRoute] = useState<'/' | '/app' | '/privacy'>(() => {
    const isPwa = checkStandaloneContext();
    if (shouldAutoRedirectRootToApp(isPwa)) {
      window.history.replaceState(
        null,
        '',
        '/app' + window.location.search + window.location.hash,
      );
      applyAppViewportLock(true);
      return '/app';
    }
    const initial = normalizeRoute(window.location.pathname);
    applyAppViewportLock(initial === '/app');
    return initial;
  });

  // Verrouille synchro html/body avant peinture pour empêcher tout saut de footer au rechargement
  useLayoutEffect(() => {
    applyAppViewportLock(route === '/app');
  }, [route]);

  const navigate = useCallback((to: string) => {
    const nextRoute = normalizeRoute(to);
    applyAppViewportLock(nextRoute === '/app');
    window.history.pushState(null, '', to);
    setRoute(nextRoute);
    if (nextRoute !== '/app') {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, []);

  // Si Android évalue `(display-mode: standalone)` juste après le premier cycle de reload,
  // bascule automatiquement dans `/app` et désactive tout retour accidentel vers la Landing Page.
  useEffect(() => {
    const mq = window.matchMedia('(display-mode: standalone)');
    const syncStandalone = () => {
      if (checkStandaloneContext()) {
        setStandalone(true);
        if (window.location.pathname === '/') {
          window.history.replaceState(
            null,
            '',
            '/app' + window.location.search + window.location.hash,
          );
          applyAppViewportLock(true);
          setRoute('/app');
        }
      }
    };
    syncStandalone();
    mq.addEventListener?.('change', syncStandalone);
    return () => mq.removeEventListener?.('change', syncStandalone);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const isPwa = checkStandaloneContext();
      if (isPwa && window.location.pathname === '/') {
        window.history.replaceState(null, '', '/app');
        applyAppViewportLock(true);
        setRoute('/app');
        return;
      }
      const next = normalizeRoute(window.location.pathname);
      applyAppViewportLock(next === '/app');
      setRoute(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (route === '/app') {
      document.title = 'Second Brain — Remember';
    } else if (route === '/privacy') {
      document.title = 'Politique de confidentialité — Second Brain';
    } else {
      document.title = 'Second Brain — Ta mémoire de lecture, active et 100 % locale';
    }
  }, [route]);

  if (route === '/app') {
    // En mode PWA téléchargée/installée, on ne propose jamais de quitter l'app vers la Landing Page
    return <App onNavigateHome={standalone ? undefined : () => navigate('/')} />;
  }
  if (route === '/privacy') {
    return <PrivacyPage onNavigate={navigate} />;
  }
  return <LandingPage onNavigate={navigate} />;
}
