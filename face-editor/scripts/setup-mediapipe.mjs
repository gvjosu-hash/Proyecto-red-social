// Copia los binarios WASM de MediaPipe a public/ (sin depender de un CDN) y,
// si hay red, descarga el modelo FaceLandmarker para servirlo también localmente.
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmDst = join(root, 'public/mediapipe/wasm');
const modelDst = join(root, 'public/mediapipe/face_landmarker.task');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

if (existsSync(wasmSrc)) {
  mkdirSync(wasmDst, { recursive: true });
  cpSync(wasmSrc, wasmDst, { recursive: true });
  console.log('[mediapipe] WASM copiado a public/mediapipe/wasm');
}

if (!existsSync(modelDst)) {
  try {
    const res = await fetch(MODEL_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    writeFileSync(modelDst, Buffer.from(await res.arrayBuffer()));
    console.log('[mediapipe] Modelo descargado en public/mediapipe/face_landmarker.task');
  } catch (e) {
    console.warn(`[mediapipe] No se pudo descargar el modelo (${e.message}); se usará el CDN de Google en tiempo de ejecución.`);
  }
}
