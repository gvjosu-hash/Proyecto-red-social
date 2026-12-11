import type { Transform } from '../types';
import { createCanvas, gaussianishBlur, get2d } from './imageProcessing';
import type { PlacedMask } from './segmentation';

/**
 * Integración suave del rostro con la escena (aproximación a la clonación de
 * Poisson / "seamless cloning").
 *
 * En el borde del recorte medimos cuánto difiere la escena del rostro pegado,
 * canal por canal. Esa diferencia se interpola hacia el interior con una
 * convolución normalizada (equivale a una "membrana" suave) y se suma al
 * rostro. Así el borde coincide con la luz y el color de la escena sin tocar
 * el detalle del rostro (ojos, poros, barba), que es de alta frecuencia.
 *
 * El campo se calcula a baja resolución (es de baja frecuencia por definición)
 * y se aplica a resolución completa con interpolación bilineal.
 */
export interface BlendField {
  /** tamaño del rostro (px del lienzo del rostro) para el que se calculó */
  fw: number;
  fh: number;
  /** resolución del campo */
  w: number;
  h: number;
  /** corrección RGB por celda, en niveles sRGB 0..255 (3 floats por celda) */
  offset: Float32Array;
}

/** Matriz que lleva coordenadas del fondo a píxeles del lienzo del rostro (escala q). */
function bgToFaceMatrix(t: Transform, fw: number, fh: number, q: number): DOMMatrix {
  const sx = t.flipX ? -t.scale : t.scale;
  return new DOMMatrix()
    .scale(q, q)
    .translate(fw / 2, fh / 2)
    .scale(1 / sx, 1 / t.scale)
    .rotate(-t.rotation)
    .translate(-t.x, -t.y);
}

function readAligned(
  w: number,
  h: number,
  m: DOMMatrix,
  draw: (ctx: CanvasRenderingContext2D) => void,
): Uint8ClampedArray {
  const c = createCanvas(w, h);
  const ctx = get2d(c, true);
  ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(m);
  draw(ctx);
  return ctx.getImageData(0, 0, w, h).data;
}

export function computeBlendField(
  face: HTMLCanvasElement,
  bg: CanvasImageSource,
  t: Transform,
  overlay: PlacedMask | null,
  maxDim = 160,
): BlendField | null {
  const fw = face.width;
  const fh = face.height;
  if (fw < 4 || fh < 4) return null;
  const q = Math.min(1, maxDim / Math.max(fw, fh));
  const w = Math.max(4, Math.round(fw * q));
  const h = Math.max(4, Math.round(fh * q));
  const qx = w / fw;
  const qy = h / fh;

  const fc = createCanvas(w, h);
  const fctx = get2d(fc, true);
  fctx.imageSmoothingQuality = 'high';
  fctx.drawImage(face, 0, 0, w, h);
  const F = fctx.getImageData(0, 0, w, h).data;

  const m = bgToFaceMatrix(t, fw, fh, 1);
  const mq = new DOMMatrix().scale(qx, qy).multiply(m);
  const B = readAligned(w, h, mq, (ctx) => ctx.drawImage(bg, 0, 0));
  const O = overlay ? readAligned(w, h, mq, (ctx) => ctx.drawImage(overlay.canvas, overlay.x, overlay.y, overlay.w, overlay.h)) : null;

  const n = w * h;
  const wt = new Float32Array(n);
  const d = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  let sw = 0;
  const g = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const a = F[o + 3] / 255;
    if (a < 0.12 || B[o + 3] < 250) continue;
    // banda del borde: máxima a mitad del difuminado, nula en el interior opaco
    let wi = a >= 0.985 ? 0 : 4 * a * (1 - a) + 0.15;
    if (!wi) continue;
    const dr = B[o] - F[o];
    const dg = B[o + 1] - F[o + 1];
    const db = B[o + 2] - F[o + 2];
    // robustez: si la escena es muy distinta (pelo, fondo, gafas) no es piel
    // comparable y no debe "teñir" el rostro
    const dl = 0.299 * dr + 0.587 * dg + 0.114 * db;
    const chroma = Math.abs(dr - dl) + Math.abs(dg - dl) + Math.abs(db - dl);
    wi *= Math.exp(-((dl / 42) ** 2) - (chroma / 70) ** 2);
    if (O) wi *= 1 - O[o + 3] / 255;
    if (wi < 1e-3) continue;
    wt[i] = wi;
    d[0][i] = dr * wi;
    d[1][i] = dg * wi;
    d[2][i] = db * wi;
    sw += wi;
    g[0] += dr * wi;
    g[1] += dg * wi;
    g[2] += db * wi;
  }
  if (sw < 2) return null;
  for (let c = 0; c < 3; c++) g[c] /= sw;

  const r = Math.max(2, Math.round(Math.max(w, h) * 0.16));
  const nw = gaussianishBlur(wt, w, h, r);
  let maxW = 0;
  for (let i = 0; i < n; i++) if (nw[i] > maxW) maxW = nw[i];
  // κ: en el centro (lejos del borde) manda la diferencia media global
  const kappa = maxW * 0.08 + 1e-6;
  const offset = new Float32Array(n * 3);
  for (let c = 0; c < 3; c++) {
    const nd = gaussianishBlur(d[c], w, h, r);
    for (let i = 0; i < n; i++) {
      const v = (nd[i] + kappa * g[c]) / (nw[i] + kappa);
      offset[i * 3 + c] = Math.max(-70, Math.min(70, v));
    }
  }
  return { fw, fh, w, h, offset };
}

/**
 * out = rostro + intensidad·campo, con un desenfoque opcional ("suavizar
 * detalle") para igualar la nitidez de escenas blandas o comprimidas.
 */
export function applyBlend(
  face: HTMLCanvasElement,
  field: BlendField | null,
  strength: number,
  blurPx: number,
  out: HTMLCanvasElement,
  scratch: HTMLCanvasElement,
): void {
  const W = face.width;
  const H = face.height;
  for (const c of [out, scratch]) {
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
  }
  const useField = !!field && strength > 0 && field.fw === W && field.fh === H;
  let src: HTMLCanvasElement = face;
  if (useField) {
    const sctx = get2d(scratch, true);
    sctx.clearRect(0, 0, W, H);
    sctx.drawImage(face, 0, 0);
    const img = sctx.getImageData(0, 0, W, H);
    const px = img.data;
    const { w, h, offset } = field!;
    const sx = w / W;
    const sy = h / H;
    for (let y = 0; y < H; y++) {
      const fy = Math.min(h - 1, Math.max(0, (y + 0.5) * sy - 0.5));
      const y0 = Math.floor(fy);
      const y1 = Math.min(h - 1, y0 + 1);
      const ty = fy - y0;
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        if (px[o + 3] === 0) continue;
        const fx = Math.min(w - 1, Math.max(0, (x + 0.5) * sx - 0.5));
        const x0 = Math.floor(fx);
        const x1 = Math.min(w - 1, x0 + 1);
        const tx = fx - x0;
        const a = (y0 * w + x0) * 3;
        const b = (y0 * w + x1) * 3;
        const c = (y1 * w + x0) * 3;
        const e = (y1 * w + x1) * 3;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        for (let k = 0; k < 3; k++) {
          const v = offset[a + k] * w00 + offset[b + k] * w10 + offset[c + k] * w01 + offset[e + k] * w11;
          px[o + k] = px[o + k] + v * strength;
        }
      }
    }
    sctx.putImageData(img, 0, 0);
    src = scratch;
  }
  const octx = get2d(out);
  octx.save();
  octx.clearRect(0, 0, W, H);
  if (blurPx > 0.05 && 'filter' in octx) octx.filter = `blur(${blurPx.toFixed(2)}px)`;
  octx.drawImage(src, 0, 0);
  octx.restore();
}
