// scripts/copy-ort-wasm.mjs
// Copie les fichiers ONNX Runtime Web nécessaires dans public/wasm/
// afin d'éviter tout chargement CDN bloqué par la CSP Manifest V3.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const FILES_TO_COPY = [
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
];

const rootRequire = createRequire(import.meta.url);
const transformersEntry = rootRequire.resolve('@huggingface/transformers');
const transformersRequire = createRequire(transformersEntry);
const ortEntry = transformersRequire.resolve('onnxruntime-web');
const ortDistDir = path.dirname(ortEntry);

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const targetDir = path.resolve(scriptDir, '../public/wasm');
fs.mkdirSync(targetDir, { recursive: true });

for (const file of FILES_TO_COPY) {
  const src = path.join(ortDistDir, file);
  const dest = path.join(targetDir, file);
  if (!fs.existsSync(src)) {
    throw new Error(`[copy-ort-wasm] Fichier introuvable : ${src}`);
  }
  fs.copyFileSync(src, dest);
}

console.log(`[copy-ort-wasm] Copié ${FILES_TO_COPY.length} fichiers dans public/wasm/`);
