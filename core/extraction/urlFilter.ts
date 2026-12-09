// core/extraction/urlFilter.ts
import type { CaptureSettings } from '../settings';

export interface UrlFilterResult {
  skip: boolean;
  reason?: string;
}

const PRIVATE_IP_PATTERNS = [
  /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/,
  /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/,
  /^192\.168\.\d{1,3}\.\d{1,3}$/,
  /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/,
  /^0\.0\.0\.0$/,
  /^\[?::1\]?$/,
];

const SYSTEM_EXCLUDED_DOMAINS = [
  // Authentification
  'accounts.google.com',
  'login.microsoftonline.com',
  'login.live.com',
  'auth0.com',
  // Webmails & messageries
  'mail.google.com',
  'outlook.live.com',
  'outlook.office.com',
  'outlook.office365.com',
  'mail.yahoo.com',
  'mail.proton.me',
  'discord.com',
  'slack.com',
  'app.slack.com',
  'teams.microsoft.com',
  'web.whatsapp.com',
  'web.telegram.org',
  // Outils SaaS / éditeurs
  'docs.google.com',
  'sheets.google.com',
  'slides.google.com',
  'drive.google.com',
  'calendar.google.com',
  'meet.google.com',
  'notion.so',
  'figma.com',
  'miro.com',
  'trello.com',
  'linear.app',
  'excalidraw.com',
];

const AUTH_PATH_REGEX = /\/(login|signin|sign-in|signup|sign-up|register|auth|oauth|oauth2|sso|logout|signout)(\/|$|\?)/i;

const SEARCH_ENGINE_PATTERNS = [
  { host: /(^|\.)google\.[a-z.]+$/i, path: /^\/search$/i },
  { host: /(^|\.)bing\.com$/i, path: /^\/search$/i },
  { host: /(^|\.)ecosia\.org$/i, path: /^\/search$/i },
  { host: /(^|\.)search\.brave\.com$/i, path: /^\/search$/i },
  { host: /(^|\.)duckduckgo\.com$/i, queryParam: 'q' },
  { host: /(^|\.)qwant\.com$/i, queryParam: 'q' },
];

export function extractDomain(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function matchesDomainPattern(hostname: string, pattern: string): boolean {
  const cleanHost = hostname.toLowerCase().replace(/^www\./, '');
  const cleanPattern = pattern.trim().toLowerCase().replace(/^www\./, '');
  if (!cleanPattern) return false;

  if (cleanPattern.startsWith('*.')) {
    const base = cleanPattern.slice(2);
    return cleanHost === base || cleanHost.endsWith(`.${base}`);
  }

  return cleanHost === cleanPattern || cleanHost.endsWith(`.${cleanPattern}`);
}

export function isDomainBlacklisted(url: string, blacklist: string[]): boolean {
  const domain = extractDomain(url);
  if (!domain) return false;
  return blacklist.some((pattern) => matchesDomainPattern(domain, pattern));
}

export function shouldSkipUrl(
  url: string,
  settings: Pick<CaptureSettings, 'blacklist' | 'enableSystemExclusions'>,
): UrlFilterResult {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { skip: true, reason: 'invalid-url' };
  }

  // Toujours exclure les protocoles non web (chrome://, about:, file://, etc.)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { skip: true, reason: 'non-http' };
  }

  const hostname = parsed.hostname.toLowerCase();

  // 1. Liste noire utilisateur
  if (settings.blacklist.some((pattern) => matchesDomainPattern(hostname, pattern))) {
    return { skip: true, reason: 'blacklisted' };
  }

  if (!settings.enableSystemExclusions) {
    return { skip: false };
  }

  // 2. Réseau local / privé / intranet / ports non standards
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.intra') ||
    hostname.endsWith('.internal') ||
    /(^|\.)intranet(\.|$)/.test(hostname) ||
    /(^|\.)webmail(\.|$)/.test(hostname) ||
    PRIVATE_IP_PATTERNS.some((re) => re.test(hostname))
  ) {
    return { skip: true, reason: 'local-or-intranet' };
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    return { skip: true, reason: 'non-standard-port' };
  }

  // 3. Domaines système exclus (auth, webmails, messageries, outils SaaS)
  if (SYSTEM_EXCLUDED_DOMAINS.some((domain) => matchesDomainPattern(hostname, domain))) {
    return { skip: true, reason: 'system-excluded-domain' };
  }

  // 4. Pages d'authentification par chemin
  if (AUTH_PATH_REGEX.test(parsed.pathname)) {
    return { skip: true, reason: 'auth-page' };
  }

  // 5. Pages de résultats de moteurs de recherche
  for (const engine of SEARCH_ENGINE_PATTERNS) {
    if (!engine.host.test(hostname)) continue;
    if (engine.path && engine.path.test(parsed.pathname)) {
      return { skip: true, reason: 'search-results' };
    }
    if (engine.queryParam && parsed.searchParams.has(engine.queryParam)) {
      return { skip: true, reason: 'search-results' };
    }
  }

  return { skip: false };
}
