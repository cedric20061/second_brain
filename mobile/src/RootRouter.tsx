// mobile/src/RootRouter.tsx
import { useCallback, useEffect, useState } from 'react';
import App from './App';
import LandingPage from './LandingPage';
import PrivacyPage from './PrivacyPage';

function isStandalonePwa(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
  );
}

function shouldAutoRedirectRootToApp(): boolean {
  if (window.location.pathname !== '/') return false;
  if (isStandalonePwa()) return true;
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

export default function RootRouter() {
  const [route, setRoute] = useState<'/' | '/app' | '/privacy'>(() => {
    if (shouldAutoRedirectRootToApp()) {
      window.history.replaceState(
        null,
        '',
        '/app' + window.location.search + window.location.hash,
      );
      return '/app';
    }
    return normalizeRoute(window.location.pathname);
  });

  const navigate = useCallback((to: string) => {
    const nextRoute = normalizeRoute(to);
    window.history.pushState(null, '', to);
    setRoute(nextRoute);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(normalizeRoute(window.location.pathname));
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
    return <App onNavigateHome={() => navigate('/')} />;
  }
  if (route === '/privacy') {
    return <PrivacyPage onNavigate={navigate} />;
  }
  return <LandingPage onNavigate={navigate} />;
}
