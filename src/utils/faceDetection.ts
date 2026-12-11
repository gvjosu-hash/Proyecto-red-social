/**
 * Detección facial 100% en el navegador con MediaPipe FaceLandmarker (478 puntos).
 * La librería y el modelo se cargan bajo demanda la primera vez que se usan;
 * si la carga falla (sin red, navegador sin WASM/WebGL…), la app sigue
 * funcionando con la máscara ovalada o el lazo manual.
 */
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import type { FaceAnalysis, FaceKeypoints, Vec2 } from '../types';
import { pointInPolygon } from './geometry';

const MP_VERSION = '1.3.0'; // debe coincidir con package.json
const BASE = import.meta.env.BASE_URL;
// Primero los recursos locales (copiados por scripts/setup-mediapipe.mjs), luego CDN.
const WASM_URLS = [`${BASE}mediapipe/wasm`, `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`];
const MODEL_URLS = [
  `${BASE}mediapipe/face_landmarker.task`,
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
];

export async function firstReachable(urls: string[], probe: (u: string) => string): Promise<string> {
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
const NOSE_TIP = 1;
const CHIN = 152;
const FOREHEAD = 10;

let landmarkerPromise: Promise<FaceLandmarker> | null = null;

let filesetPromise: ReturnType<typeof loadFileset> | null = null;

async function loadFileset() {
  const { FilesetResolver } = await import('@mediapipe/tasks-vision');
  const wasmUrl = await firstReachable(WASM_URLS, (u) => `${u}/vision_wasm_internal.wasm`);
  return FilesetResolver.forVisionTasks(wasmUrl);
}

/** Runtime WASM de MediaPipe, compartido por el detector y el segmentador. */
export function getVisionFileset() {
  if (!filesetPromise) {
    filesetPromise = loadFileset().catch((e) => {
      filesetPromise = null;
      throw e;
    });
  }
  return filesetPromise;
}

async function createLandmarker(): Promise<FaceLandmarker> {
  const { FaceLandmarker } = await import('@mediapipe/tasks-vision');
  const modelUrl = await firstReachable(MODEL_URLS, (u) => u);
  const fileset = await getVisionFileset();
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
    return {
      leftEye: avg(EYE_A),
      rightEye: avg(EYE_B),
      nose: P(NOSE_TIP),
      chin: P(CHIN),
      forehead: P(FOREHEAD),
      oval: FACE_OVAL.map(P),
      points: pts.map((_, i) => P(i)),
      z: pts.map((p) => p.z * W),
    };
  });
}

function mapKeypoints(k: FaceKeypoints, f: (p: Vec2) => Vec2, zScale = 1): FaceKeypoints {
  return {
    leftEye: f(k.leftEye),
    rightEye: f(k.rightEye),
    nose: f(k.nose),
    chin: f(k.chin),
    forehead: f(k.forehead),
    oval: k.oval.map(f),
    points: k.points.map(f),
    z: k.z.map((v) => v * zScale),
  };
}

export const eyeDist = (k: FaceKeypoints) => Math.hypot(k.rightEye[0] - k.leftEye[0], k.rightEye[1] - k.leftEye[1]);
const eyeMid = (k: Pick<FaceKeypoints, 'leftEye' | 'rightEye'>): Vec2 => [(k.leftEye[0] + k.rightEye[0]) / 2, (k.leftEye[1] + k.rightEye[1]) / 2];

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
  return (await detectAll(c)).map((f) => mapKeypoints(f, map, 1 / k));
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

/**
 * Cara principal de la escena: prueba la imagen entera y, si no encuentra
 * nada (caras pequeñas en fotos de grupo), la recorre en ventanas solapadas
 * ampliadas. Devuelve la cara más grande (a igualdad, la más centrada).
 */
export async function detectSceneFace(image: HTMLImageElement): Promise<FaceKeypoints | null> {
  const W = image.naturalWidth;
  const H = image.naturalHeight;
  let faces = await detectAll(image);
  if (!faces.length) {
    const side = Math.round(Math.min(W, H) / 1.4);
    const step = Math.round(side / 2);
    const xs: number[] = [];
    const ys: number[] = [];
    for (let x = 0; ; x += step) { xs.push(Math.min(x, W - side)); if (x + side >= W) break; }
    for (let y = 0; ; y += step) { ys.push(Math.min(y, H - side)); if (y + side >= H) break; }
    for (const y of ys) for (const x of xs) faces.push(...(await detectInRegion(image, [x, y, side, side])));
    // quitar duplicados de ventanas solapadas
    faces = faces.filter((f, i) => !faces.slice(0, i).some((g) => Math.hypot(...sub(eyeMid(f), eyeMid(g))) < eyeDist(g) * 0.5));
  }
  if (!faces.length) return null;
  const c: Vec2 = [W / 2, H / 2];
  const diag = Math.hypot(W, H);
  return faces.sort((a, b) => eyeDist(b) - eyeDist(a) || Math.hypot(...sub(eyeMid(a), c)) / diag - Math.hypot(...sub(eyeMid(b), c)) / diag)[0];
}

// ---------------------------------------------------------------------------
// Análisis de pose e iluminación (para elegir la mejor foto entre varias)
// ---------------------------------------------------------------------------

/** Coordenadas en el "marco de la cara": origen entre los ojos, x a lo largo de los ojos, unidad = distancia entre ojos. */
export function faceFrame(k: Pick<FaceKeypoints, 'leftEye' | 'rightEye'>) {
  const mid = eyeMid(k);
  const ex = k.rightEye[0] - k.leftEye[0];
  const ey = k.rightEye[1] - k.leftEye[1];
  const d = Math.max(1e-6, Math.hypot(ex, ey));
  const c = ex / d;
  const s = ey / d;
  return (p: Vec2): Vec2 => {
    const dx = p[0] - mid[0];
    const dy = p[1] - mid[1];
    return [(c * dx + s * dy) / d, (-s * dx + c * dy) / d];
  };
}

/**
 * Pose a partir de los puntos clave + luz a partir de los píxeles.
 * `source` puede ser la foto origen o el fondo.
 */
export function analyzeFace(source: CanvasImageSource, k: FaceKeypoints): FaceAnalysis {
  const toFace = faceFrame(k);
  const nose = toFace(k.nose);
  const chin = toFace(k.chin);
  const yaw = nose[0];
  const pitch = nose[1] / Math.max(1e-3, chin[1]);

  // Luz: luminancia media de cada mitad de la cara (en una miniatura de 96 px)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of k.oval) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const N = 96;
  const sc = N / Math.max(w, h);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * sc));
  c.height = Math.max(1, Math.round(h * sc));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, x0, y0, w, h, 0, 0, c.width, c.height);
  const data = ctx.getImageData(0, 0, c.width, c.height).data;
  let lSum = 0, lN = 0, rSum = 0, rN = 0;
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      const p: Vec2 = [x0 + (x + 0.5) / sc, y0 + (y + 0.5) / sc];
      if (!pointInPolygon(k.oval, p)) continue;
      const o = (y * c.width + x) * 4;
      const lum = (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255;
      if (toFace(p)[0] < 0) { lSum += lum; lN++; } else { rSum += lum; rN++; }
    }
  }
  const lm = lN ? lSum / lN : 0;
  const rm = rN ? rSum / rN : 0;
  const luma = lN + rN ? (lSum + rSum) / (lN + rN) : 0;
  const light = lm + rm > 1e-3 ? (rm - lm) / (rm + lm) : 0;
  return { yaw, pitch, light, luma };
}

/**
 * Coincidencia 0..100 entre la cara de una foto y la del fondo. Prueba también
 * la foto volteada (el giro y la luz cambian de signo) y devuelve la mejor opción.
 */
export function matchScore(src: FaceAnalysis, dst: FaceAnalysis): { score: number; mirror: boolean } {
  const cost = (mirror: boolean) => {
    const yaw = mirror ? -src.yaw : src.yaw;
    const light = mirror ? -src.light : src.light;
    return (
      Math.abs(yaw - dst.yaw) * 3 +
      Math.abs(src.pitch - dst.pitch) * 2.5 +
      Math.abs(light - dst.light) * 2 +
      Math.abs(src.luma - dst.luma) * 0.6
    );
  };
  const a = cost(false);
  const b = cost(true) + 0.03; // ligera preferencia por no voltear
  const best = Math.min(a, b);
  return { score: Math.round(100 * Math.exp(-best * 1.2)), mirror: b < a };
}
