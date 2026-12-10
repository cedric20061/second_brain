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

export async function generateEmbedding(text: string): Promise<number[]> {
  const model = await getModel();
  const output = await model(text.slice(0, 2000), {
    pooling: 'mean',
    normalize: true,
  });
  return Array.from(output.data as Float32Array);
}