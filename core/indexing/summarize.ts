// core/indexing/summarize.ts
import { generateEmbeddings } from './embeddings';

interface ChromeSummarizerSession {
  summarize(input: string): Promise<string>;
  destroy(): void;
}

interface ChromeSummarizerAPI {
  availability(): Promise<string>;
  create(options?: {
    type?: 'key-points' | 'tldr' | 'teaser' | 'headline';
    format?: 'plain-text' | 'markdown';
    length?: 'short' | 'medium' | 'long';
  }): Promise<ChromeSummarizerSession>;
}

const MAX_CANDIDATE_SENTENCES = 24;
const SUMMARY_SENTENCE_COUNT = 3;

export type SummarizerEngine = 'chrome-gemini-nano' | 'minilm-extractive';

export interface SummarizerEngineInfo {
  engine: SummarizerEngine;
  chromeApiStatus: string;
}

/**
 * Détecte quel moteur de résumé local est actif sur ce navigateur :
 * - 'chrome-gemini-nano' si l'API Summarizer intégrée (Gemini Nano) est prête
 * - 'minilm-extractive' sinon (fallback universel via embeddings MiniLM)
 */
export async function getSummarizerEngineInfo(): Promise<SummarizerEngineInfo> {
  try {
    const api = (globalThis as { Summarizer?: ChromeSummarizerAPI }).Summarizer;
    if (!api || typeof api.availability !== 'function') {
      return { engine: 'minilm-extractive', chromeApiStatus: 'unsupported' };
    }

    const status = await api.availability();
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
 * 2. Sinon, bascule automatiquement sur un résumé extractif via MiniLM (3 phrases représentatives).
 */
export async function generateSummary(
  text: string,
  pageEmbedding: number[],
): Promise<string> {
  const chromeSummary = await tryChromeSummarizer(text);
  if (chromeSummary) return chromeSummary;

  return extractiveSummary(text, pageEmbedding);
}

async function tryChromeSummarizer(text: string): Promise<string | null> {
  try {
    const api = (globalThis as { Summarizer?: ChromeSummarizerAPI }).Summarizer;
    if (!api || typeof api.availability !== 'function') return null;

    const status = await api.availability();
    if (status !== 'available' && status !== 'readily') return null;

    const session = await api.create({
      type: 'tldr',
      format: 'plain-text',
      length: 'short',
    });

    try {
      const result = (await session.summarize(text.slice(0, 6000))).trim();
      return result.length >= 20 ? result : null;
    } finally {
      session.destroy();
    }
  } catch {
    return null;
  }
}

async function extractiveSummary(
  text: string,
  pageEmbedding: number[],
): Promise<string> {
  const sentences = splitSentences(text).slice(0, MAX_CANDIDATE_SENTENCES);
  if (sentences.length === 0) return text.slice(0, 240).trim();
  if (sentences.length <= SUMMARY_SENTENCE_COUNT) return sentences.join(' ');

  const embeddings = await generateEmbeddings(sentences);
  const scoresToPage = embeddings.map((emb) => dotProduct(emb, pageEmbedding));

  // Sélection MMR (Maximal Marginal Relevance) : pertinence + diversité
  const selectedIndices: number[] = [];
  const lambda = 0.75;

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

      const mmrScore = lambda * scoresToPage[i] - (1 - lambda) * maxSimToSelected;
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
  if (sentences.length === 0) return candidateText.trim().slice(0, 180) || null;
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

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 35 && s.length <= 320);
}

function dotProduct(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) sum += a[i] * b[i];
  return sum;
}
