// Copia los binarios WASM de MediaPipe a public/ (sin depender de un CDN) y,
// si hay red, descarga los modelos para servirlos también localmente:
//  - FaceLandmarker (478 puntos faciales)
//  - Selfie multiclass (segmentación: fondo, pelo, piel, ropa…)
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmDst = join(root, 'public/mediapipe/wasm');
const MODELS = [
  {
    dst: join(root, 'public/mediapipe/face_landmarker.task'),
    url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  },
  {
    dst: join(root, 'public/mediapipe/selfie_multiclass_256x256.tflite'),
    url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite',
  },
];

if (existsSync(wasmSrc)) {
  mkdirSync(wasmDst, { recursive: true });
  cpSync(wasmSrc, wasmDst, { recursive: true });
  console.log('[mediapipe] WASM copiado a public/mediapipe/wasm');
}

for (const m of MODELS) {
  if (existsSync(m.dst)) continue;
  try {
    const res = await fetch(m.url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    writeFileSync(m.dst, Buffer.from(await res.arrayBuffer()));
    console.log(`[mediapipe] Modelo descargado: ${m.dst.split('/').pop()}`);
  } catch (e) {
    console.warn(`[mediapipe] No se pudo descargar ${m.url} (${e.message}); se usará el CDN de Google al usar la app.`);
  }
}
