import type { Adjustments, LabStats, MaskSettings, Transform, Vec2 } from '../types';
import { labStats, processFacePixels, rgb8ToLab, rgbaToLab, type LabTransfer } from './colorMath';
import { DEG, bgToLayer, layerToBg, shapeBounds, traceShape } from './geometry';
import type { PlacedMask } from './segmentation';

/**
 * Capa del rostro ya recortada: píxeles en Lab + alfa difuminado.
 * Se reconstruye solo cuando cambia la máscara (no con cada slider).
 */
export interface FaceLayer {
  width: number;
  height: number;
  /** esquina superior izquierda del recorte dentro de la imagen origen (px origen) */
  offsetX: number;
  offsetY: number;
  /** px de la capa por px de la foto origen (≤ 1: el recorte se reduce si es enorme) */
  k: number;
  /** foto de origen de la que sale esta capa */
  sourceId: string;
  lab: Float32Array;
  mask: Float32Array;
  /** estadísticas Lab de toda la zona enmascarada (para Reinhard global) */
  stats: LabStats | null;
  /** colocación fija en la escena (capas generadas desde el modelo 3D) */
  place?: Transform;
}

export function createCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function get2d(c: HTMLCanvasElement, readFrequently = false): CanvasRenderingContext2D {
  const ctx = c.getContext('2d', { willReadFrequently: readFrequently });
  if (!ctx) throw new Error('Canvas 2D no disponible');
  return ctx;
}

// ---------------------------------------------------------------------------
// Difuminado: desenfoque de caja separable, 3 pasadas ≈ gaussiano. O(n) por pasada
// independientemente del radio, y no depende de ctx.filter (Safari antiguo).
// ---------------------------------------------------------------------------

function boxBlurH(src: Float32Array, dst: Float32Array, w: number, h: number, r: number) {
  const norm = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let x = -r; x <= r; x++) if (x >= 0 && x < w) acc += src[row + x];
    for (let x = 0; x < w; x++) {
      dst[row + x] = acc * norm;
      const xOut = x - r;
      const xIn = x + r + 1;
      if (xOut >= 0) acc -= src[row + xOut];
      if (xIn < w) acc += src[row + xIn];
    }
  }
}

function boxBlurV(src: Float32Array, dst: Float32Array, w: number, h: number, r: number) {
  const norm = 1 / (2 * r + 1);
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) if (y >= 0 && y < h) acc += src[y * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = acc * norm;
      const yOut = y - r;
      const yIn = y + r + 1;
      if (yOut >= 0) acc -= src[yOut * w + x];
      if (yIn < h) acc += src[yIn * w + x];
    }
  }
}

export function gaussianishBlur(data: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(1, Math.round(radius));
  const a = Float32Array.from(data);
  const tmp = new Float32Array(data.length);
  for (let pass = 0; pass < 3; pass++) {
    boxBlurH(a, tmp, w, h, r);
    boxBlurV(tmp, a, w, h, r);
  }
  return a;
}

// ---------------------------------------------------------------------------
// Construcción de la capa del rostro
// ---------------------------------------------------------------------------

export function buildFaceLayer(
  src: CanvasImageSource & { width: number; height: number },
  settings: MaskSettings,
  sourceId: string,
  maxDim = 1400,
  /** máscara de precisión (pelo/fondo) en coordenadas de la foto origen */
  refine?: PlacedMask | null,
): FaceLayer | null {
  const { shape, feather } = settings;
  const b = shapeBounds(shape);
  const pad = Math.ceil(feather) + 2;
  const x0 = Math.max(0, Math.floor(b.x0 - pad));
  const y0 = Math.max(0, Math.floor(b.y0 - pad));
  const x1 = Math.min(src.width, Math.ceil(b.x1 + pad));
  const y1 = Math.min(src.height, Math.ceil(b.y1 + pad));
  const sw = x1 - x0;
  const sh = y1 - y0;
  if (sw < 4 || sh < 4) return null;
  // Resolución de trabajo: las fotos de móvil pueden tener caras de 2000+ px;
  // limitarlas mantiene los sliders fluidos sin pérdida visible (rara vez se
  // pegan más grandes que eso en el fondo).
  const k = Math.min(1, maxDim / Math.max(sw, sh));
  const w = Math.max(4, Math.round(sw * k));
  const h = Math.max(4, Math.round(sh * k));

  // Píxeles del recorte
  const pix = createCanvas(w, h);
  const pctx = get2d(pix, true);
  pctx.imageSmoothingQuality = 'high';
  pctx.drawImage(src, x0, y0, sw, sh, 0, 0, w, h);
  const rgba = pctx.getImageData(0, 0, w, h).data;

  // Máscara dura
  const mc = createCanvas(w, h);
  const mctx = get2d(mc, true);
  mctx.fillStyle = '#fff';
  mctx.scale(k, k);
  traceShape(mctx, shape, x0, y0);
  mctx.fill();
  const mdata = mctx.getImageData(0, 0, w, h).data;
  let mask: Float32Array = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = mdata[i * 4 + 3] / 255;

  // Precisión: multiplicar por la máscara de segmentación (antes del difuminado,
  // para que el borde con el pelo quede igual de suave que el resto)
  if (refine) {
    const rc = createCanvas(w, h);
    const rctx = get2d(rc, true);
    // fuera de la región analizada se conserva todo (blanco opaco);
    // dentro, el alfa de la máscara
    rctx.fillStyle = '#fff';
    rctx.fillRect(0, 0, w, h);
    const rx = Math.round((refine.x - x0) * k);
    const ry = Math.round((refine.y - y0) * k);
    const rw = Math.round(refine.w * k);
    const rh = Math.round(refine.h * k);
    rctx.clearRect(rx, ry, rw, rh);
    rctx.imageSmoothingQuality = 'high';
    rctx.drawImage(refine.canvas, rx, ry, rw, rh);
    const rdata = rctx.getImageData(0, 0, w, h).data;
    for (let i = 0; i < w * h; i++) mask[i] *= rdata[i * 4 + 3] / 255;
  }

  // Difuminado hacia dentro: tras el blur el borde original queda en 0.5;
  // re-mapeamos [0.5, 1] -> [0, 1] para que no asome nada de fuera de la forma.
  const f = feather * k;
  if (f > 0.5) {
    mask = gaussianishBlur(mask, w, h, f / 2);
    for (let i = 0; i < mask.length; i++) {
      const t = Math.min(1, Math.max(0, (mask[i] - 0.5) * 2));
      mask[i] = t * t * (3 - 2 * t); // smoothstep
    }
  }

  const lab = rgbaToLab(rgba, w * h);
  return { width: w, height: h, offsetX: x0, offsetY: y0, k, sourceId, lab, mask, stats: labStats(lab, mask) };
}

/** Punto de la foto origen -> coordenadas de la capa centradas (como usa Transform). */
export function sourceToLayer(layer: FaceLayer, p: Vec2): Vec2 {
  return [(p[0] - layer.offsetX) * layer.k - layer.width / 2, (p[1] - layer.offsetY) * layer.k - layer.height / 2];
}

/** Píxel del recorte (no centrado) -> punto de la foto origen. */
export function cropToSource(layer: FaceLayer, p: Vec2): Vec2 {
  return [p[0] / layer.k + layer.offsetX, p[1] / layer.k + layer.offsetY];
}

/**
 * Vuelca un borrador hecho para otra geometría de capa (misma foto origen) en
 * uno nuevo, para no perder lo borrado al editar el recorte.
 */
export function remapEraser(
  old: { canvas: HTMLCanvasElement; offsetX: number; offsetY: number; k: number },
  layer: FaceLayer,
): HTMLCanvasElement {
  // fondo blanco = "no borrado"; se vacía la zona del borrador antiguo y se
  // copia encima, conservando las transparencias parciales
  const er = createEraserCanvas(layer.width, layer.height);
  const ctx = get2d(er, true);
  const r = layer.k / old.k;
  // coordenadas enteras: evita una línea semitransparente en el borde
  const dx = Math.round((old.offsetX - layer.offsetX) * layer.k);
  const dy = Math.round((old.offsetY - layer.offsetY) * layer.k);
  const dw = Math.round(old.canvas.width * r);
  const dh = Math.round(old.canvas.height * r);
  ctx.clearRect(dx, dy, dw, dh);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(old.canvas, dx, dy, dw, dh);
  return er;
}

/** Ejecuta el pipeline de color y deja el resultado RGBA en `target`. */
export function renderFace(
  layer: FaceLayer,
  adjustments: Adjustments,
  transfer: LabTransfer | null,
  grainCell: number,
  target: HTMLCanvasElement,
): void {
  if (target.width !== layer.width || target.height !== layer.height) {
    target.width = layer.width;
    target.height = layer.height;
  }
  const ctx = get2d(target);
  const img = ctx.createImageData(layer.width, layer.height);
  processFacePixels({
    width: layer.width,
    height: layer.height,
    lab: layer.lab,
    mask: layer.mask,
    transfer,
    adjustments,
    grainCell,
    out: img.data,
  });
  ctx.putImageData(img, 0, 0);
}

/** final = procesado ∩ máscara del borrador (destination-in, acelerado por GPU). */
export function applyEraser(processed: HTMLCanvasElement, eraser: HTMLCanvasElement, final: HTMLCanvasElement): void {
  if (final.width !== processed.width || final.height !== processed.height) {
    final.width = processed.width;
    final.height = processed.height;
  }
  const ctx = get2d(final);
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, final.width, final.height);
  ctx.drawImage(processed, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(eraser, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
}

/** Lienzo del borrador: opaco = se conserva, transparente = borrado. */
export function createEraserCanvas(w: number, h: number): HTMLCanvasElement {
  const c = createCanvas(w, h);
  const ctx = get2d(c, true);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  return c;
}

/** Pincel suave: un "dab" radial con dureza variable. */
export function eraserDab(
  eraser: HTMLCanvasElement,
  x: number,
  y: number,
  radius: number,
  hardness: number,
  flow: number,
  restore: boolean,
): void {
  const ctx = get2d(eraser, true);
  const r = Math.max(0.5, radius);
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  const hard = Math.min(0.99, Math.max(0, hardness));
  g.addColorStop(0, `rgba(255,255,255,${flow})`);
  g.addColorStop(hard, `rgba(255,255,255,${flow})`);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.globalCompositeOperation = restore ? 'source-over' : 'destination-out';
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
}

// ---------------------------------------------------------------------------
// Composición
// ---------------------------------------------------------------------------

export function drawComposite(
  ctx: CanvasRenderingContext2D,
  bg: CanvasImageSource,
  face: HTMLCanvasElement | null,
  t: Transform,
  adj: Adjustments,
  showFace: boolean,
  /** pelo de la escena que debe quedar por delante del rostro */
  overlay?: PlacedMask | null,
): void {
  const { width, height } = ctx.canvas;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(bg, 0, 0, width, height);
  if (showFace && face && face.width > 1) {
    ctx.translate(t.x, t.y);
    ctx.rotate(t.rotation * DEG);
    ctx.scale(t.flipX ? -t.scale : t.scale, t.scale);
    ctx.globalAlpha = adj.opacity / 100;
    ctx.globalCompositeOperation = adj.blendMode;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(face, -face.width / 2, -face.height / 2);
    if (overlay) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(overlay.canvas, overlay.x, overlay.y, overlay.w, overlay.h);
    }
  }
  ctx.restore();
}

export async function exportComposite(
  bg: HTMLImageElement,
  face: HTMLCanvasElement | null,
  t: Transform,
  adj: Adjustments,
  type: 'image/png' | 'image/jpeg',
  quality = 0.95,
  overlay?: PlacedMask | null,
): Promise<Blob> {
  const c = createCanvas(bg.naturalWidth, bg.naturalHeight);
  const ctx = get2d(c);
  if (type === 'image/jpeg') {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
  }
  drawComposite(ctx, bg, face, t, adj, true, overlay);
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo exportar la imagen'))), type, quality),
  );
}

// ---------------------------------------------------------------------------
// Muestreo para la igualación de color
// ---------------------------------------------------------------------------

/** Lab promedio de un parche circular del fondo. */
export function sampleBgPatch(bgCtx: CanvasRenderingContext2D, cx: number, cy: number, radius: number): LabStats | null {
  const r = Math.max(1, Math.round(radius));
  const x0 = Math.max(0, Math.round(cx) - r);
  const y0 = Math.max(0, Math.round(cy) - r);
  const x1 = Math.min(bgCtx.canvas.width, Math.round(cx) + r + 1);
  const y1 = Math.min(bgCtx.canvas.height, Math.round(cy) + r + 1);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return null;
  const data = bgCtx.getImageData(x0, y0, w, h).data;
  const lab = rgbaToLab(data, w * h);
  const weights = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x0 + x - cx, y0 + y - cy);
      weights[y * w + x] = d <= r ? 1 : 0;
    }
  return labStats(lab, weights);
}

/** Lab promedio de un parche circular del rostro original (sin ajustes). */
export function sampleLayerPatch(layer: FaceLayer, cx: number, cy: number, radius: number): LabStats | null {
  const r = Math.max(1, Math.round(radius));
  const samples: number[] = [];
  const weights: number[] = [];
  for (let y = Math.round(cy) - r; y <= Math.round(cy) + r; y++) {
    if (y < 0 || y >= layer.height) continue;
    for (let x = Math.round(cx) - r; x <= Math.round(cx) + r; x++) {
      if (x < 0 || x >= layer.width) continue;
      if (Math.hypot(x - cx, y - cy) > r) continue;
      const i = y * layer.width + x;
      samples.push(layer.lab[i * 3], layer.lab[i * 3 + 1], layer.lab[i * 3 + 2]);
      weights.push(layer.mask[i] > 0.5 ? 1 : layer.mask[i]);
    }
  }
  if (!samples.length) return null;
  return labStats(Float32Array.from(samples), Float32Array.from(weights));
}

/**
 * Estadísticas Lab del fondo bajo la huella del rostro colocado (la cara
 * original de la escena), ponderadas por la máscara. Es el destino del
 * modo "Reinhard global".
 */
export function footprintStats(bgCtx: CanvasRenderingContext2D, layer: FaceLayer, t: Transform): LabStats | null {
  const hw = layer.width / 2;
  const hh = layer.height / 2;
  const corners: Vec2[] = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map((p) => layerToBg(t, p as Vec2));
  const W = bgCtx.canvas.width;
  const H = bgCtx.canvas.height;
  const x0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[0]))));
  const y0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[1]))));
  const x1 = Math.min(W, Math.ceil(Math.max(...corners.map((c) => c[0]))));
  const y1 = Math.min(H, Math.ceil(Math.max(...corners.map((c) => c[1]))));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return null;
  const data = bgCtx.getImageData(x0, y0, w, h).data;
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 60000)));
  const lab: number[] = [];
  const weights: number[] = [];
  const tmp = new Float32Array(3);
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const [lx, ly] = bgToLayer(t, [x0 + x + 0.5, y0 + y + 0.5]);
      const px = Math.floor(lx + hw);
      const py = Math.floor(ly + hh);
      if (px < 0 || py < 0 || px >= layer.width || py >= layer.height) continue;
      const m = layer.mask[py * layer.width + px];
      if (m < 0.5) continue;
      const o = (y * w + x) * 4;
      rgb8ToLab(data[o], data[o + 1], data[o + 2], tmp, 0);
      lab.push(tmp[0], tmp[1], tmp[2]);
      weights.push(m);
    }
  }
  if (!weights.length) return null;
  return labStats(Float32Array.from(lab), Float32Array.from(weights));
}
