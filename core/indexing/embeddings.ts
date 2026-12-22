// core/indexing/embeddings.ts
import type { FeatureExtractionPipeline } from '@huggingface/transformers';

let modelPromise: Promise<FeatureExtractionPipeline> | null = null;

async function getModel(): Promise<FeatureExtractionPipeline> {
  if (!modelPromise) {
    modelPromise = (async () => {
      // Lazy-load : n'importe Transformers.js / ONNX qu'au premier besoin réel
      const { pipeline, env } = await import('@huggingface/transformers');
      env.allowLocalModels = false;
      env.useBrowserCache = true; // le modèle est mis en cache après le premier téléchargement
      // Désactive la mise en cache WASM par blob: URL (interdite par la CSP MV3 script-src 'self')
      env.useWasmCache = false;

      // Force le chargement local des binaires ONNX depuis l'extension (évite cdn.jsdelivr.net bloqué par la CSP MV3)
      if (env.backends.onnx?.wasm) {
        const wasmBase = browser.runtime.getURL('wasm/' as any);
        env.backends.onnx.wasm.wasmPaths = {
          mjs: `${wasmBase}ort-wasm-simd-threaded.asyncify.mjs`,
          wasm: `${wasmBase}ort-wasm-simd-threaded.asyncify.wasm`,
        };
        env.backends.onnx.wasm.numThreads = 1;
        env.backends.onnx.wasm.proxy = false;
      }

      console.log('[Embeddings] Chargement du modèle...');
      return pipeline(
        'feature-extraction',
        'Xenova/all-MiniLM-L6-v2',
        { dtype: 'q8' },
      ) as Promise<FeatureExtractionPipeline>;
    })();
  }
  return modelPromise;
}

/**
 * Construit le texte d'entrée pour MiniLM (fenêtre utile ~256 tokens ≈ 1200-1500 car.)
 * en plaçant toujours le titre en tête pour ancrer le sujet principal de la page.
 */
export function buildEmbeddingText(title: string | null | undefined, text: string): string {
  const cleanTitle = (title ?? '').replace(/\s+/g, ' ').trim();
  const cleanBody = text.replace(/\s+/g, ' ').trim();
  if (!cleanTitle) return cleanBody.slice(0, 2000);
  if (!cleanBody) return cleanTitle.slice(0, 2000);
  if (cleanBody.toLowerCase().startsWith(cleanTitle.toLowerCase())) {
    return cleanBody.slice(0, 2000);
  }
  return `${cleanTitle}\n\n${cleanBody}`.slice(0, 2000);
}

export async function generateEmbedding(text: string): Promise<number[]> {
  const model = await getModel();
  const output = await model(text.slice(0, 2000), {
    pooling: 'mean',
    normalize: true,
  });
  return Array.from(output.data as Float32Array);
}

/**
 * Calcule les embeddings d'un lot de phrases en une seule passe (beaucoup plus rapide qu'une boucle).
 */
export async function generateEmbeddings(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const model = await getModel();
  const truncated = texts.map((t) => t.slice(0, 512));
  const output = await model(truncated, {
    pooling: 'mean',
    normalize: true,
  });
  return output.tolist() as number[][];
}