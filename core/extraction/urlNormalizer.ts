// core/extraction/urlNormalizer.ts

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ref_src',
  'ref_url',
  'source',
  '_ga',
  '_gl',
  'igshid',
  'si',
  'spm',
]);

/**
 * Normalise une URL pour la déduplication :
 * - utilise <link rel="canonical"> s'il est valide et sur le même origine
 * - supprime le fragment (#...)
 * - supprime les paramètres de tracking (utm_*, fbclid, gclid, etc.)
 * - normalise le slash final (hors racine)
 */
export function normalizeUrl(rawUrl: string, canonicalHref?: string | null): string {
  let targetUrl = rawUrl;

  if (canonicalHref) {
    try {
      const current = new URL(rawUrl);
      const canonical = new URL(canonicalHref, rawUrl);
      // On n'accepte le canonical que s'il reste sur le même origine (évite les canonicals mal configurés)
      if (
        (canonical.protocol === 'http:' || canonical.protocol === 'https:') &&
        canonical.origin === current.origin
      ) {
        targetUrl = canonical.toString();
      }
    } catch {
      // Ignore un canonical invalide
    }
  }

  try {
    const parsed = new URL(targetUrl);
    parsed.hash = '';

    for (const key of [...parsed.searchParams.keys()]) {
      const lower = key.toLowerCase();
      if (lower.startsWith('utm_') || TRACKING_PARAMS.has(lower)) {
        parsed.searchParams.delete(key);
      }
    }

    // Trie les paramètres restants pour une clé stable
    parsed.searchParams.sort();

    let result = parsed.toString();
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/') && !parsed.search) {
      result = result.slice(0, -1);
    }
    return result;
  } catch {
    return rawUrl;
  }
}

/**
 * Calcule un hash SHA-256 hexadécimal du texte normalisé pour détecter les doublons de contenu.
 */
export async function computeContentHash(text: string): Promise<string> {
  const normalized = text.toLowerCase().replace(/\s+/g, ' ').trim();
  const data = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
