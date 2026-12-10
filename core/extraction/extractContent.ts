// core/extraction/extractContent.ts
import { Readability, isProbablyReaderable } from '@mozilla/readability';
import { normalizeUrl } from './urlNormalizer';
import type { ExtractedPage } from '../types';

export interface ExtractOptions {
  force?: boolean;
  minWordCount?: number;
}

const DEFAULT_MIN_WORD_COUNT = 300;
const MAX_LINK_TEXT_RATIO = 0.5;

export function extractContent(
  doc: Document,
  url: string,
  options: ExtractOptions = {},
): ExtractedPage | null {
  const { force = false, minWordCount = DEFAULT_MIN_WORD_COUNT } = options;
  const canonicalHref = doc.querySelector('link[rel="canonical"]')?.getAttribute('href');
  const normalizedUrl = normalizeUrl(url, canonicalHref);

  // Pré-filtre rapide avant de cloner le DOM (évite Readability.parse() sur les pages non éditoriales)
  if (!force && !isProbablyReaderable(doc)) {
    return null;
  }

  // Clone obligatoire : Readability mute le DOM passé en argument
  const clonedDoc = doc.cloneNode(true) as Document;
  const reader = new Readability(clonedDoc, {
    charThreshold: force ? 0 : 200,
  });

  const article = reader.parse();

  if (article && article.textContent) {
    const cleanText = article.textContent.trim();

    if (!force) {
      if (countWords(cleanText) < minWordCount) {
        return null;
      }
      if (article.content && getLinkTextRatio(article.content, doc) > MAX_LINK_TEXT_RATIO) {
        return null;
      }
    }

    if (cleanText.length >= (force ? 20 : 200)) {
      return {
        url: normalizedUrl,
        title: (article.title || doc.title || normalizedUrl).trim(),
        content: article.content ?? '',
        textContent: cleanText,
        excerpt: (article.excerpt || cleanText.slice(0, 200)).trim(),
        siteName: article.siteName ?? null,
        byline: article.byline ?? null,
        capturedAt: Date.now(),
        lang: doc.documentElement.lang || null,
      };
    }
  }

  // En capture manuelle (forcée), on garde un fallback si Readability n'a rien extrait
  if (force) {
    const fallbackText = (doc.body?.innerText ?? '').replace(/\s+/g, ' ').trim();
    if (fallbackText.length < 20) return null;

    return {
      url: normalizedUrl,
      title: (doc.title || normalizedUrl).trim(),
      content: '',
      textContent: fallbackText,
      excerpt: fallbackText.slice(0, 200),
      siteName: null,
      byline: null,
      capturedAt: Date.now(),
      lang: doc.documentElement.lang || null,
    };
  }

  return null;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Calcule la proportion de texte contenu dans des liens <a> par rapport au texte total.
 * Un ratio élevé (> 0.5) indique généralement une page d'accueil, un portail ou un listing.
 */
function getLinkTextRatio(html: string, doc: Document): number {
  const container = doc.createElement('div');
  container.innerHTML = html;

  const totalLength = (container.textContent ?? '').replace(/\s+/g, ' ').trim().length;
  if (totalLength === 0) return 1;

  let linkLength = 0;
  const links = container.querySelectorAll('a');
  for (const link of links) {
    linkLength += (link.textContent ?? '').replace(/\s+/g, ' ').trim().length;
  }

  return linkLength / totalLength;
}