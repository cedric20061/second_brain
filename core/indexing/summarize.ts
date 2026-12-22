// core/indexing/summarize.ts
import { generateEmbeddings } from './embeddings';

interface ChromeSummarizerSession {
  summarize(input: string): Promise<string>;
  destroy(): void;
}

interface ChromeSummarizerOptions {
  type?: 'key-points' | 'tldr' | 'teaser' | 'headline';
  format?: 'plain-text' | 'markdown';
  length?: 'short' | 'medium' | 'long';
  outputLanguage?: string;
  expectedInputLanguages?: string[];
  sharedContext?: string;
}

interface ChromeSummarizerAPI {
  availability(options?: ChromeSummarizerOptions): Promise<string>;
  create(options?: ChromeSummarizerOptions): Promise<ChromeSummarizerSession>;
}

const MAX_CANDIDATE_SENTENCES = 32;
const SUMMARY_SENTENCE_COUNT = 3;
const SUPPORTED_SUMMARY_LANGUAGES = new Set(['de', 'en', 'es', 'fr', 'ja']);

// Mémorise pour la session si Chrome Summarizer échoue faute de config d'exécution locale
let chromeSummarizerUnavailable = false;

const ABBREVIATION_END_REGEX =
  /\b(?:e\.g|i\.e|vs|etc|cf|fig|dr|mr|mrs|ms|prof|st|no|approx|ex|p|pp|v|inc|ltd|corp)\.$/i;

export type SummarizerEngine = 'chrome-gemini-nano' | 'minilm-extractive';

export interface SummarizerEngineInfo {
  engine: SummarizerEngine;
  chromeApiStatus: string;
}

function resolveOutputLanguage(lang?: string | null): string {
  if (lang) {
    const base = lang.trim().toLowerCase().split(/[-_]/)[0];
    if (SUPPORTED_SUMMARY_LANGUAGES.has(base)) {
      return base;
    }
  }
  return 'en';
}

function buildSummarizerOptions(outputLanguage: string, title?: string): ChromeSummarizerOptions {
  return {
    type: 'tldr',
    format: 'plain-text',
    length: 'short',
    outputLanguage,
    expectedInputLanguages: [outputLanguage],
    ...(title ? { sharedContext: `Article titled: ${title}` } : {}),
  };
}

/**
 * Détecte quel moteur de résumé local est actif sur ce navigateur :
 * - 'chrome-gemini-nano' si l'API Summarizer intégrée (Gemini Nano) est prête
 * - 'minilm-extractive' sinon (fallback universel via embeddings MiniLM)
 */
export async function getSummarizerEngineInfo(): Promise<SummarizerEngineInfo> {
  if (chromeSummarizerUnavailable) {
    return { engine: 'minilm-extractive', chromeApiStatus: 'no-execution-config' };
  }

  try {
    const api = (globalThis as { Summarizer?: ChromeSummarizerAPI }).Summarizer;
    if (!api || typeof api.availability !== 'function') {
      return { engine: 'minilm-extractive', chromeApiStatus: 'unsupported' };
    }

    const status = await api.availability(buildSummarizerOptions('en'));
    if (status === 'available' || status === 'readily') {
      return { engine: 'chrome-gemini-nano', chromeApiStatus: status };
    }
    return { engine: 'minilm-extractive', chromeApiStatus: status };
  } catch {
    return { engine: 'minilm-extractive', chromeApiStatus: 'unavailable' };
  }
}

/**
 * Génère un résumé 100 % local :
 * 1. Utilise l'API Summarizer intégrée à Chrome (Gemini Nano) si disponible sur la machine.
 * 2. Sinon, bascule automatiquement sur un résumé extractif via MiniLM (3 phrases représentatives
 *    échantillonnées sur l'ensemble du document et comparées au centroïde + titre).
 */
export async function generateSummary(
  text: string,
  pageEmbedding: number[],
  title?: string,
  lang?: string | null,
): Promise<string> {
  const chromeSummary = await tryChromeSummarizer(text, title, lang);
  if (chromeSummary) return chromeSummary;

  return extractiveSummary(text, pageEmbedding, title);
}

async function tryChromeSummarizer(
  text: string,
  title?: string,
  lang?: string | null,
): Promise<string | null> {
  if (chromeSummarizerUnavailable) return null;

  try {
    const api = (globalThis as { Summarizer?: ChromeSummarizerAPI }).Summarizer;
    if (!api || typeof api.availability !== 'function') return null;

    const outputLanguage = resolveOutputLanguage(lang);
    const baseOptions = buildSummarizerOptions(outputLanguage);

    const status = await api.availability(baseOptions);
    if (status !== 'available' && status !== 'readily') return null;

    const session = await api.create(buildSummarizerOptions(outputLanguage, title));

    try {
      const cleanInput = splitSentences(text).join(' ').slice(0, 6000) || text.slice(0, 6000);
      const result = (await session.summarize(cleanInput)).trim();
      return result.length >= 20 ? result : null;
    } finally {
      session.destroy();
    }
  } catch (err) {
    const msg = (err as Error)?.message ?? '';
    if (/execution config|not supported/i.test(msg)) {
      // Chrome signale le modèle présent mais sans config d'exécution pour Summarizer :
      // on évite de répéter l'échec à chaque capture et on utilise MiniLM.
      chromeSummarizerUnavailable = true;
    }
    return null;
  }
}

async function extractiveSummary(
  text: string,
  pageEmbedding: number[],
  title?: string,
): Promise<string> {
  const allSentences = splitSentences(text);
  if (allSentences.length === 0) return text.replace(/\s+/g, ' ').slice(0, 240).trim();
  if (allSentences.length <= SUMMARY_SENTENCE_COUNT) return allSentences.join(' ');

  // Échantillonnage sur tout l'article (et non uniquement les 24 premières phrases)
  const sentences = sampleAcrossDocument(allSentences, MAX_CANDIDATE_SENTENCES);

  const cleanTitle = title?.trim() ?? '';
  const batchInputs = cleanTitle ? [...sentences, cleanTitle] : sentences;
  const allEmbeddings = await generateEmbeddings(batchInputs);

  const embeddings = cleanTitle ? allEmbeddings.slice(0, sentences.length) : allEmbeddings;
  const titleEmbedding = cleanTitle ? allEmbeddings[sentences.length] : null;

  // Centroïde sémantique de l'ensemble de l'article (plus fiable que les 256 premiers tokens seuls)
  const centroid = computeNormalizedCentroid(embeddings);
  const targetVector = titleEmbedding
    ? blendVectors(centroid, 0.65, titleEmbedding, 0.35)
    : centroid.length > 0
      ? centroid
      : pageEmbedding;

  const scoresToDoc = embeddings.map((emb, idx) => {
    const semantic = dotProduct(emb, targetVector);
    // Léger bonus de position pour favoriser les phrases introductives/thèses à pertinence égale
    const positionBonus = 0.04 * (1 - idx / Math.max(1, sentences.length - 1));
    return semantic + positionBonus;
  });

  // Sélection MMR (Maximal Marginal Relevance) : pertinence + diversité
  const selectedIndices: number[] = [];
  const lambda = 0.72;

  while (selectedIndices.length < SUMMARY_SENTENCE_COUNT) {
    let bestIdx = -1;
    let bestScore = -Infinity;

    for (let i = 0; i < sentences.length; i++) {
      if (selectedIndices.includes(i)) continue;

      let maxSimToSelected = 0;
      for (const sIdx of selectedIndices) {
        const sim = dotProduct(embeddings[i], embeddings[sIdx]);
        if (sim > maxSimToSelected) maxSimToSelected = sim;
      }

      const mmrScore = lambda * scoresToDoc[i] - (1 - lambda) * maxSimToSelected;
      if (mmrScore > bestScore) {
        bestScore = mmrScore;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) break;
    selectedIndices.push(bestIdx);
  }

  // Restitue les phrases dans leur ordre d'apparition d'origine
  selectedIndices.sort((a, b) => a - b);
  return selectedIndices.map((i) => sentences[i]).join(' ');
}

/**
 * Retourne la phrase la plus proche sémantiquement de la page courante
 * (utilisé pour expliquer « Pourquoi ce lien ? » dans les suggestions).
 */
export async function findClosestSentence(
  pageEmbedding: number[],
  candidateText: string,
): Promise<string | null> {
  const sentences = splitSentences(candidateText).slice(0, 10);
  if (sentences.length === 0) return candidateText.replace(/\s+/g, ' ').trim().slice(0, 180) || null;
  if (sentences.length === 1) return sentences[0];

  const embeddings = await generateEmbeddings(sentences);
  let bestIdx = 0;
  let bestScore = -Infinity;

  for (let i = 0; i < embeddings.length; i++) {
    const score = dotProduct(embeddings[i], pageEmbedding);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return sentences[bestIdx];
}

/**
 * Découpe un texte structuré par paragraphes en vraies phrases de prose,
 * en évitant de coller les titres aux paragraphes et en ignorant le code / bruit UI.
 */
export function splitSentences(text: string): string[] {
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split(/\n+/)
    .map((p) => p.replace(/[ \t]+/g, ' ').trim())
    .filter((p) => p.length >= 40);

  const result: string[] = [];
  const seen = new Set<string>();

  for (const para of paragraphs) {
    // Ignore les lignes sans ponctuation de phrase (souvent titres, sommaires, menus)
    if (!/[.!?]/.test(para)) continue;

    const rawParts = para.split(/(?<=[.!?]["'»”)]*)\s+(?=[A-ZÀ-ÖØ-Þ"«“(0-9])/);
    const merged: string[] = [];

    for (const part of rawParts) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      if (merged.length > 0 && ABBREVIATION_END_REGEX.test(merged[merged.length - 1])) {
        merged[merged.length - 1] = `${merged[merged.length - 1]} ${trimmed}`;
      } else {
        merged.push(trimmed);
      }
    }

    for (const sentence of merged) {
      if (!isCleanProseSentence(sentence)) continue;
      const key = sentence.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(sentence);
    }
  }

  return result;
}

function isCleanProseSentence(sentence: string): boolean {
  if (sentence.length < 45 || sentence.length > 300) return false;
  if (!/[.!?]["'»”)]*$/.test(sentence)) return false;

  const words = sentence.split(/\s+/);
  if (words.length < 7) return false;

  // Rejette les fragments dominés par des URLs, du code ou des symboles
  if (/https?:\/\//i.test(sentence)) return false;
  const letterCount = (sentence.match(/[a-zA-ZÀ-ÖØ-öø-ÿ]/g) ?? []).length;
  if (letterCount / sentence.length < 0.6) return false;

  return true;
}

function sampleAcrossDocument(sentences: string[], maxCount: number): string[] {
  if (sentences.length <= maxCount) return sentences;

  // Conserve toujours les 4 premières phrases (thèse / intro), puis échantillonne uniformément le reste
  const headCount = Math.min(4, maxCount);
  const picked = sentences.slice(0, headCount);
  const rest = sentences.slice(headCount);
  const remainingSlots = maxCount - headCount;

  for (let i = 0; i < remainingSlots; i++) {
    const idx = Math.floor((i * rest.length) / remainingSlots);
    picked.push(rest[idx]);
  }
  return picked;
}

function computeNormalizedCentroid(vectors: number[][]): number[] {
  if (vectors.length === 0) return [];
  const dim = vectors[0].length;
  const sum = new Array<number>(dim).fill(0);
  for (const v of vectors) {
    for (let i = 0; i < dim; i++) sum[i] += v[i];
  }
  return normalizeVector(sum);
}

function blendVectors(a: number[], wa: number, b: number[], wb: number): number[] {
  const len = Math.min(a.length, b.length);
  const out = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    out[i] = a[i] * wa + b[i] * wb;
  }
  return normalizeVector(out);
}

function normalizeVector(v: number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < v.length; i++) normSq += v[i] * v[i];
  const norm = Math.sqrt(normSq);
  if (norm === 0) return v;
  return v.map((x) => x / norm);
}

function dotProduct(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) sum += a[i] * b[i];
  return sum;
}
