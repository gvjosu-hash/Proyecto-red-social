/**
 * Segmentación por clases con MediaPipe (modelo "selfie multiclass"):
 * 0 fondo · 1 pelo · 2 piel del cuerpo · 3 piel de la cara · 4 ropa · 5 otros.
 *
 * Se usa para que el recorte sea preciso:
 *  - en TU foto: quitar el pelo de la frente/sienes (conservando barba y bigote)
 *    y los trozos de fondo que se cuelan por los bordes;
 *  - en la ESCENA: mantener su flequillo por delante de tu cara.
 */
import type { ImageSegmenter } from '@mediapipe/tasks-vision';
import type { FaceKeypoints, Vec2 } from '../types';
import { faceFrame, firstReachable, getVisionFileset } from './faceDetection';

const MODEL_URLS = [
  `${import.meta.env.BASE_URL}mediapipe/selfie_multiclass_256x256.tflite`,
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite',
];

const CLS_BACKGROUND = 0;
const CLS_HAIR = 1;

/** Probabilidades de pelo y fondo en una región de la imagen. */
export interface SegMask {
  /** región de la imagen analizada (px de la imagen) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** resolución de la máscara */
  mw: number;
  mh: number;
  hair: Float32Array;
  background: Float32Array;
}

/** Máscara alfa lista para aplicar, situada en coordenadas de la imagen. */
export interface PlacedMask {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  w: number;
  h: number;
}

let segPromise: Promise<ImageSegmenter> | null = null;

async function createSegmenter(): Promise<ImageSegmenter> {
  const { ImageSegmenter } = await import('@mediapipe/tasks-vision');
  const fileset = await getVisionFileset();
  const modelAssetPath = await firstReachable(MODEL_URLS, (u) => u);
  const make = (delegate: 'GPU' | 'CPU') =>
    ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath, delegate },
      runningMode: 'IMAGE',
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    });
  try {
    return await make('GPU');
  } catch {
    return await make('CPU');
  }
}

function getSegmenter(): Promise<ImageSegmenter> {
  if (!segPromise) {
    segPromise = createSegmenter().catch((e) => {
      segPromise = null;
      throw e;
    });
  }
  return segPromise;
}

/** Región cuadrada alrededor de la cara (incluye pelo y algo de fondo). */
export function headRegion(kp: FaceKeypoints, imgW: number, imgH: number): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of kp.oval) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2 - (y1 - y0) * 0.1; // un poco hacia arriba: el pelo
  const side = Math.max(x1 - x0, y1 - y0) * 1.9;
  const x = Math.max(0, Math.round(cx - side / 2));
  const y = Math.max(0, Math.round(cy - side / 2));
  return [x, y, Math.min(imgW, Math.round(cx + side / 2)) - x, Math.min(imgH, Math.round(cy + side / 2)) - y];
}

export async function segmentRegion(image: CanvasImageSource, region: [number, number, number, number], maxDim = 512): Promise<SegMask | null> {
  const [x, y, w, h] = region;
  if (w < 8 || h < 8) return null;
  const seg = await getSegmenter();
  const k = Math.min(1, maxDim / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(8, Math.round(w * k));
  c.height = Math.max(8, Math.round(h * k));
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, x, y, w, h, 0, 0, c.width, c.height);
  let out: SegMask | null = null;
  seg.segment(c, (res) => {
    const masks = res.confidenceMasks;
    if (!masks || masks.length <= CLS_HAIR) return;
    // copiar: los datos solo son válidos dentro del callback
    out = {
      x, y, w, h,
      mw: masks[CLS_HAIR].width,
      mh: masks[CLS_HAIR].height,
      hair: masks[CLS_HAIR].getAsFloat32Array().slice(),
      background: masks[CLS_BACKGROUND].getAsFloat32Array().slice(),
    };
  });
  return out;
}

// ---------------------------------------------------------------------------

const ss = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Cejas y ojos: nunca se tratan como pelo aunque el modelo dude
const PROTECT = [
  70, 63, 105, 66, 107, 55, 65, 52, 53, 46, 300, 293, 334, 296, 336, 285, 295, 282, 283, 276,
  33, 160, 158, 133, 153, 144, 362, 385, 387, 263, 373, 380,
];

/**
 * Peso de "zona donde el pelo NO debe estar sobre la cara": 1 en la frente y
 * sienes, 0 desde la nariz hacia abajo (para conservar barba y bigote), y 0
 * cerca de cejas y ojos.
 */
function hairZone(kp: FaceKeypoints, lowerStart: number, lowerEnd: number) {
  const toFace = faceFrame(kp);
  const protect = PROTECT.filter((i) => i < kp.points.length).map((i) => toFace(kp.points[i]));
  return (p: Vec2) => {
    const n = toFace(p);
    const vertical = 1 - ss(lowerStart, lowerEnd, n[1]);
    if (vertical <= 0) return 0;
    let md = Infinity;
    for (const q of protect) md = Math.min(md, (n[0] - q[0]) ** 2 + (n[1] - q[1]) ** 2);
    return vertical * ss(0.07, 0.15, Math.sqrt(md));
  };
}

/**
 * Máscara "qué conservar" de TU foto: quita pelo en la zona alta de la cara y
 * el fondo. Se multiplica por la máscara del recorte.
 */
export function buildKeepMask(seg: SegMask, kp: FaceKeypoints, opts: { hair: boolean; background: boolean }): PlacedMask {
  const c = document.createElement('canvas');
  c.width = seg.mw;
  c.height = seg.mh;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(seg.mw, seg.mh);
  const zone = hairZone(kp, 0.15, 0.55);
  for (let v = 0; v < seg.mh; v++) {
    for (let u = 0; u < seg.mw; u++) {
      const i = v * seg.mw + u;
      let keep = 1;
      if (opts.hair) {
        const hz = zone([seg.x + ((u + 0.5) / seg.mw) * seg.w, seg.y + ((v + 0.5) / seg.mh) * seg.h]);
        if (hz > 0) keep *= 1 - hz * ss(0.3, 0.7, seg.hair[i]);
      }
      if (opts.background) keep *= 1 - ss(0.35, 0.8, seg.background[i]);
      const o = i * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
      img.data[o + 3] = keep * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return { canvas: c, x: seg.x, y: seg.y, w: seg.w, h: seg.h };
}

/**
 * Capa con el pelo de la ESCENA que cae sobre la cara (flequillo, mechones),
 * para dibujarla por encima de tu rostro y que no quede "cortado".
 */
export function buildSceneHairOverlay(bg: CanvasImageSource, seg: SegMask, kp: FaceKeypoints): PlacedMask {
  const zone = hairZone(kp, 0.2, 0.5);
  const m = document.createElement('canvas');
  m.width = seg.mw;
  m.height = seg.mh;
  const mctx = m.getContext('2d')!;
  const img = mctx.createImageData(seg.mw, seg.mh);
  for (let v = 0; v < seg.mh; v++) {
    for (let u = 0; u < seg.mw; u++) {
      const i = v * seg.mw + u;
      const hz = zone([seg.x + ((u + 0.5) / seg.mw) * seg.w, seg.y + ((v + 0.5) / seg.mh) * seg.h]);
      const a = hz * ss(0.4, 0.8, seg.hair[i]);
      const o = i * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
      img.data[o + 3] = a * 255;
    }
  }
  mctx.putImageData(img, 0, 0);
  // píxeles originales de la escena recortados por esa máscara (a resolución nativa)
  const c = document.createElement('canvas');
  c.width = seg.w;
  c.height = seg.h;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(bg, seg.x, seg.y, seg.w, seg.h, 0, 0, seg.w, seg.h);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(m, 0, 0, seg.w, seg.h);
  ctx.globalCompositeOperation = 'source-over';
  return { canvas: c, x: seg.x, y: seg.y, w: seg.w, h: seg.h };
}
