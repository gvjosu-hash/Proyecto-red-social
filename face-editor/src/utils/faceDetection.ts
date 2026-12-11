/**
 * Detección facial 100% en el navegador con MediaPipe FaceLandmarker (478 puntos).
 * La librería y el modelo se cargan bajo demanda la primera vez que se usan;
 * si la carga falla (sin red, navegador sin WASM/WebGL…), la app sigue
 * funcionando con la máscara ovalada o el lazo manual.
 */
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import type { FaceKeypoints, Vec2 } from '../types';

const MP_VERSION = '1.3.0'; // debe coincidir con package.json
const BASE = import.meta.env.BASE_URL;
// Primero los recursos locales (copiados por scripts/setup-mediapipe.mjs), luego CDN.
const WASM_URLS = [`${BASE}mediapipe/wasm`, `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`];
const MODEL_URLS = [
  `${BASE}mediapipe/face_landmarker.task`,
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
];

async function firstReachable(urls: string[], probe: (u: string) => string): Promise<string> {
  for (const u of urls) {
    try {
      const res = await fetch(probe(u), { method: 'HEAD' });
      const type = res.headers.get('content-type') ?? '';
      // el servidor de desarrollo devuelve index.html (200) para rutas inexistentes
      if (res.ok && !type.includes('text/html')) return u;
    } catch {
      /* probar el siguiente */
    }
  }
  return urls[urls.length - 1];
}

/** Contorno facial (FACE_OVAL) de MediaPipe Face Mesh, en orden. */
const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];
// Comisuras de cada ojo (ojo derecho / izquierdo del sujeto)
const EYE_A = [33, 133];
const EYE_B = [362, 263];

let landmarkerPromise: Promise<FaceLandmarker> | null = null;

async function createLandmarker(): Promise<FaceLandmarker> {
  const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
  const wasmUrl = await firstReachable(WASM_URLS, (u) => `${u}/vision_wasm_internal.wasm`);
  const modelUrl = await firstReachable(MODEL_URLS, (u) => u);
  const fileset = await FilesetResolver.forVisionTasks(wasmUrl);
  const make = (delegate: 'GPU' | 'CPU') =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelUrl, delegate },
      runningMode: 'IMAGE',
      numFaces: 5,
    });
  try {
    return await make('GPU');
  } catch {
    return await make('CPU');
  }
}

export function getLandmarker(): Promise<FaceLandmarker> {
  if (!landmarkerPromise) {
    landmarkerPromise = createLandmarker().catch((e) => {
      landmarkerPromise = null; // permitir reintentar
      throw e;
    });
  }
  return landmarkerPromise;
}

type Source = HTMLImageElement | HTMLCanvasElement;
const srcSize = (s: Source) =>
  s instanceof HTMLImageElement ? [s.naturalWidth, s.naturalHeight] : [s.width, s.height];

/** Detecta todos los rostros (máx. 5) en coordenadas de la imagen dada. */
async function detectAll(image: Source): Promise<FaceKeypoints[]> {
  const lm = await getLandmarker();
  const res = lm.detect(image);
  const [W, H] = srcSize(image);
  return (res.faceLandmarks ?? []).map((pts) => {
    const P = (i: number): Vec2 => [pts[i].x * W, pts[i].y * H];
    const avg = (ids: number[]): Vec2 => {
      const ps = ids.map(P);
      return [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];
    };
    // Orden semántico (no por x) para que la alineación funcione con caras giradas.
    return { leftEye: avg(EYE_A), rightEye: avg(EYE_B), oval: FACE_OVAL.map(P) };
  });
}

const eyeDist = (k: FaceKeypoints) => Math.hypot(k.rightEye[0] - k.leftEye[0], k.rightEye[1] - k.leftEye[1]);
const eyeMid = (k: FaceKeypoints): Vec2 => [(k.leftEye[0] + k.rightEye[0]) / 2, (k.leftEye[1] + k.rightEye[1]) / 2];

/** El rostro más grande de la imagen (foto origen). */
export async function detectFace(image: HTMLImageElement): Promise<FaceKeypoints | null> {
  let faces = await detectAll(image);
  if (!faces.length) faces = await detectInRegion(image, [0, 0, image.naturalWidth, image.naturalHeight], 1024);
  return faces.sort((a, b) => eyeDist(b) - eyeDist(a))[0] ?? null;
}

/**
 * Detecta dentro de una región ampliándola. El detector de MediaPipe es de
 * corto alcance: con caras pequeñas (fotos de grupo) recortar y ampliar ayuda mucho.
 */
async function detectInRegion(image: HTMLImageElement, [x, y, w, h]: number[], target = 640): Promise<FaceKeypoints[]> {
  const k = target / Math.max(w, h);
  const c = document.createElement('canvas');
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, x, y, w, h, 0, 0, c.width, c.height);
  const map = (p: Vec2): Vec2 => [x + p[0] / k, y + p[1] / k];
  return (await detectAll(c)).map((f) => ({ leftEye: map(f.leftEye), rightEye: map(f.rightEye), oval: f.oval.map(map) }));
}

/**
 * Rostro del fondo más cercano a `center` (donde el usuario colocó la cara).
 * Prueba primero una ventana ampliada alrededor del punto y luego la imagen entera.
 */
export async function detectFaceNear(image: HTMLImageElement, center: Vec2, approxSize: number): Promise<FaceKeypoints | null> {
  const W = image.naturalWidth;
  const H = image.naturalHeight;
  const pick = (faces: FaceKeypoints[]) =>
    faces.sort((a, b) => Math.hypot(...sub(eyeMid(a), center)) - Math.hypot(...sub(eyeMid(b), center)))[0] ?? null;
  for (const factor of [2.2, 4]) {
    const side = Math.min(Math.max(W, H), Math.max(64, approxSize * factor));
    const x0 = Math.max(0, Math.min(W - side, center[0] - side / 2));
    const y0 = Math.max(0, Math.min(H - side, center[1] - side / 2));
    const faces = await detectInRegion(image, [x0, y0, Math.min(side, W), Math.min(side, H)]);
    if (faces.length) return pick(faces);
  }
  return pick(await detectAll(image));
}

const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
