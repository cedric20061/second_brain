// core/extraction/extractContent.ts
import { Readability, isProbablyReaderable } from '@mozilla/readability';
import { normalizeUrl } from './urlNormalizer';
import type { ExtractedPage } from '../types';

export interface ExtractOptions {
  force?: boolean;
  minWordCount?: number;
}

export interface PagePreview {
  url: string;
  title: string;
  text: string;
}

const DEFAULT_MIN_WORD_COUNT = 300;
const MAX_LINK_TEXT_RATIO = 0.5;

const BLOCK_TAGS = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'LI', 'BLOCKQUOTE', 'DIV', 'SECTION', 'ARTICLE',
  'PRE', 'TR', 'DT', 'DD', 'HEADER', 'MAIN',
]);

const NOISE_SELECTOR = 'script, style, noscript, svg, button, nav, form, iframe, aside, footer, figcaption';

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
    const cleanText = article.content
      ? extractCleanTextFromHtml(article.content, doc)
      : normalizePlainText(article.textContent);

    if (!force) {
      if (countWords(cleanText) < minWordCount) {
        return null;
      }
      if (article.content && getLinkTextRatio(article.content, doc) > MAX_LINK_TEXT_RATIO) {
        return null;
      }
    }

    if (cleanText.length >= (force ? 20 : 200)) {
      const cleanExcerpt =
        (article.excerpt && article.excerpt.trim().length >= 40
          ? article.excerpt.trim()
          : firstParagraphExcerpt(cleanText, 220));

      return {
        url: normalizedUrl,
        title: (article.title || doc.title || normalizedUrl).trim(),
        content: article.content ?? '',
        textContent: cleanText,
        excerpt: cleanExcerpt,
        siteName: article.siteName ?? null,
        byline: article.byline ?? null,
        capturedAt: Date.now(),
        lang: doc.documentElement.lang || null,
      };
    }
  }

  // En capture manuelle (forcée), on garde un fallback si Readability n'a rien extrait
  if (force) {
    const fallbackText = extractBodySnippet(doc, 8000);
    if (fallbackText.length < 20) return null;

    return {
      url: normalizedUrl,
      title: (doc.title || normalizedUrl).trim(),
      content: '',
      textContent: fallbackText,
      excerpt: firstParagraphExcerpt(fallbackText, 220),
      siteName: null,
      byline: null,
      capturedAt: Date.now(),
      lang: doc.documentElement.lang || null,
    };
  }

  return null;
}

/**
 * Extrait un aperçu léger (titre + meta description + extrait de contenu) pour
 * rechercher des suggestions en lecture seule, sans exiger les seuils stricts de capture.
 */
export function extractPagePreview(doc: Document, url: string): PagePreview | null {
  const canonicalHref = doc.querySelector('link[rel="canonical"]')?.getAttribute('href');
  const normalizedUrl = normalizeUrl(url, canonicalHref);

  const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim();
  const h1Text = doc.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim();
  const title = (doc.title || ogTitle || h1Text || '').trim();

  const metaDesc = (
    doc.querySelector('meta[name="description"]')?.getAttribute('content') ||
    doc.querySelector('meta[property="og:description"]')?.getAttribute('content') ||
    ''
  ).replace(/\s+/g, ' ').trim();

  const bodySnippet = extractBodySnippet(doc, 1800);
  const parts: string[] = [];
  if (metaDesc && !bodySnippet.toLowerCase().startsWith(metaDesc.toLowerCase().slice(0, 60))) {
    parts.push(metaDesc);
  }
  if (bodySnippet) {
    parts.push(bodySnippet);
  }

  const text = parts.join('\n\n').slice(0, 2000).trim();
  if ((title + ' ' + text).trim().length < 40) {
    return null;
  }

  return { url: normalizedUrl, title: title || normalizedUrl, text };
}

/**
 * Convertit le HTML nettoyé par Readability en prose structurée par paragraphes (\n\n),
 * en retirant les blocs bruyants (boutons, SVG, nav, gros blocs de code <pre>).
 */
export function extractCleanTextFromHtml(html: string, doc: Document): string {
  const container = doc.createElement('div');
  container.innerHTML = html;

  for (const el of container.querySelectorAll(NOISE_SELECTOR)) {
    el.remove();
  }

  // On retire les blocs <pre> (code multi-lignes) qui polluent les résumés et la fenêtre MiniLM,
  // sauf si la page est essentiellement composée de code.
  const withoutPre = container.cloneNode(true) as HTMLElement;
  for (const pre of withoutPre.querySelectorAll('pre')) {
    pre.remove();
  }

  const proseText = collectStructuredText(withoutPre);
  if (proseText.length >= 80) {
    return proseText;
  }

  return collectStructuredText(container);
}

function extractBodySnippet(doc: Document, maxChars: number): string {
  const root =
    doc.querySelector('article') ||
    doc.querySelector('main') ||
    doc.querySelector('[role="main"]') ||
    doc.body;

  if (!root) return '';

  const clone = root.cloneNode(true) as HTMLElement;
  for (const el of clone.querySelectorAll(`${NOISE_SELECTOR}, header, pre`)) {
    el.remove();
  }

  const text = collectStructuredText(clone);
  if (text.length >= 40) {
    return text.slice(0, maxChars).trim();
  }

  return normalizePlainText(doc.body?.innerText ?? '').slice(0, maxChars).trim();
}

function collectStructuredText(root: Node): string {
  const chunks: string[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      if (node.nodeValue) chunks.push(node.nodeValue);
      return;
    }
    if (node.nodeType !== 1) return;

    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (tag === 'BR') {
      chunks.push('\n');
      return;
    }

    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock) chunks.push('\n\n');
    for (const child of el.childNodes) {
      walk(child);
    }
    if (isBlock) chunks.push('\n\n');
  };

  walk(root);
  return normalizePlainText(chunks.join(''));
}

function normalizePlainText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00A0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function firstParagraphExcerpt(text: string, maxLen: number): string {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length >= 40 && /[.!?]$/.test(p));
  const best = paragraphs[0] ?? text.replace(/\s+/g, ' ').trim();
  return best.slice(0, maxLen).trim();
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