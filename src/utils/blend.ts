import type { Transform } from '../types';
import { createCanvas, gaussianishBlur, get2d } from './imageProcessing';
import type { PlacedMask } from './segmentation';

/**
 * Integración del rostro con la escena. Tres capas, de lo grueso a lo fino:
 *
 * 1. **Luz de la escena** (sombreado): el rostro pegado toma el patrón de luz y
 *    sombra de la cara original de la escena (lado iluminado, sombra de la
 *    nariz, brillo de la frente). Se mide la iluminación *relativa* de la piel
 *    en ambas caras con una convolución normalizada que ignora barba, cejas,
 *    ojos y pelo, y se aplica como ganancia: tus rasgos y tu barba se
 *    conservan, pero la luz es la de la escena.
 * 2. **Fundir bordes** (≈ clonación de Poisson): la diferencia de color que
 *    queda en el borde se interpola hacia el interior como una membrana suave.
 * 3. **Nitidez**: se estima cuánto desenfoque necesita tu rostro para tener la
 *    misma textura que la escena (fotos de cine, comprimidas o movidas).
 *
 * Todo lo de baja frecuencia se calcula a baja resolución y se aplica con
 * interpolación bilineal.
 */
export interface BlendField {
  /** tamaño del lienzo del rostro para el que se calculó */
  fw: number;
  fh: number;
  /** resolución del campo */
  w: number;
  h: number;
  /** ganancia de luminosidad por celda (1 = sin cambio), ya elevada a la intensidad */
  gain: Float32Array;
  /** corrección del borde: log de la razón de luminosidad por celda */
  lum: Float32Array;
  /** corrección del borde: desplazamiento de color (3 floats por celda, sin luminosidad) */
  chroma: Float32Array;
}

export interface BlendOptions {
  /** 0..1 intensidad de la luz de la escena */
  shade: number;
}

const ss = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Matriz que lleva coordenadas del fondo a píxeles del lienzo del rostro. */
function bgToFaceMatrix(t: Transform, fw: number, fh: number): DOMMatrix {
  const sx = t.flipX ? -t.scale : t.scale;
  return new DOMMatrix()
    .translate(fw / 2, fh / 2)
    .scale(1 / sx, 1 / t.scale)
    .rotate(-t.rotation)
    .translate(-t.x, -t.y);
}

function readAligned(w: number, h: number, m: DOMMatrix, draw: (ctx: CanvasRenderingContext2D) => void): Uint8ClampedArray {
  const c = createCanvas(w, h);
  const ctx = get2d(c, true);
  ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(m);
  draw(ctx);
  return ctx.getImageData(0, 0, w, h).data;
}

interface Aligned {
  w: number;
  h: number;
  /** rostro (RGBA) */
  F: Uint8ClampedArray;
  /** escena bajo el rostro (RGBA) */
  B: Uint8ClampedArray;
  /** 0..1: la escena es utilizable (dentro de la imagen y sin pelo por delante) */
  valid: Float32Array;
}

/** Rostro y escena alineados píxel a píxel en una rejilla de w×h sobre el lienzo del rostro. */
function align(face: HTMLCanvasElement, bg: CanvasImageSource, t: Transform, overlay: PlacedMask | null, w: number, h: number): Aligned {
  const fw = face.width;
  const fh = face.height;
  const fc = createCanvas(w, h);
  const fctx = get2d(fc, true);
  fctx.imageSmoothingQuality = 'high';
  fctx.drawImage(face, 0, 0, w, h);
  const F = fctx.getImageData(0, 0, w, h).data;
  const m = new DOMMatrix().scale(w / fw, h / fh).multiply(bgToFaceMatrix(t, fw, fh));
  const B = readAligned(w, h, m, (ctx) => ctx.drawImage(bg, 0, 0));
  const O = overlay ? readAligned(w, h, m, (ctx) => ctx.drawImage(overlay.canvas, overlay.x, overlay.y, overlay.w, overlay.h)) : null;
  const valid = new Float32Array(w * h);
  for (let i = 0; i < valid.length; i++) {
    valid[i] = B[i * 4 + 3] >= 250 ? 1 - (O ? O[i * 4 + 3] / 255 : 0) : 0;
  }
  return { w, h, F, B, valid };
}

const luma = (d: Uint8ClampedArray, o: number) => 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];

/** Mediana ponderada de valores 0..255 (histograma). */
function weightedMedian(values: Float32Array, weights: Float32Array): number | null {
  const hist = new Float64Array(256);
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    const wi = weights[i];
    if (wi <= 0) continue;
    hist[Math.max(0, Math.min(255, values[i] | 0))] += wi;
    total += wi;
  }
  if (total <= 0) return null;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= total / 2) return v + 0.5;
  }
  return 255;
}

/** Probabilidad de que un píxel sea piel "normal" por su luminosidad relativa (excluye barba, cejas, pupilas, brillos). */
const skinLike = (rel: number) => ss(0.5, 0.72, rel) * (1 - ss(1.25, 1.55, rel));

/** Convolución normalizada: media local de `v` con pesos `wt`; donde no hay pesos, `fallback`. */
function normalizedBlur(v: Float32Array, wt: Float32Array, w: number, h: number, r: number, fallback: number, kappa: number): Float32Array {
  const vw = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) vw[i] = v[i] * wt[i];
  const num = gaussianishBlur(vw, w, h, r);
  const den = gaussianishBlur(wt, w, h, r);
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = (num[i] + kappa * fallback) / (den[i] + kappa);
  return out;
}

export function computeBlendField(
  face: HTMLCanvasElement,
  bg: CanvasImageSource,
  t: Transform,
  overlay: PlacedMask | null,
  opts: BlendOptions,
  maxDim = 200,
): BlendField | null {
  const fw = face.width;
  const fh = face.height;
  if (fw < 4 || fh < 4) return null;
  const q = Math.min(1, maxDim / Math.max(fw, fh));
  const w = Math.max(4, Math.round(fw * q));
  const h = Math.max(4, Math.round(fh * q));
  const { F, B, valid } = align(face, bg, t, overlay, w, h);
  const n = w * h;

  const alpha = new Float32Array(n);
  const Lf = new Float32Array(n);
  const Ls = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    alpha[i] = F[i * 4 + 3] / 255;
    Lf[i] = luma(F, i * 4);
    Ls[i] = luma(B, i * 4);
  }

  // ------------------------------------------------ 1. luz de la escena
  const gain = new Float32Array(n).fill(1);
  if (opts.shade > 0) {
    const innerF = new Float32Array(n);
    const innerS = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const core = ss(0.85, 0.98, alpha[i]);
      innerF[i] = core;
      innerS[i] = core * valid[i];
    }
    const skinF = weightedMedian(Lf, innerF);
    const skinS = weightedMedian(Ls, innerS);
    if (skinF && skinS && skinF > 12 && skinS > 12) {
      const wf = new Float32Array(n);
      const ws = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        wf[i] = innerF[i] * skinLike(Lf[i] / skinF);
        ws[i] = innerS[i] * skinLike(Ls[i] / skinS);
      }
      // radio ≈ 6 % del recorte: capta la sombra de la nariz o de un lado de la
      // cara, pero no los poros ni las arrugas
      const r = Math.max(2, Math.round(Math.max(w, h) * 0.06));
      let maxW = 0;
      for (let i = 0; i < n; i++) maxW = Math.max(maxW, wf[i], ws[i]);
      const kappa = maxW * 0.02 + 1e-6;
      const shF = normalizedBlur(Lf, wf, w, h, r, skinF, kappa);
      const shS = normalizedBlur(Ls, ws, w, h, r, skinS, kappa);
      const raw = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const g = shS[i] / skinS / (shF[i] / skinF);
        raw[i] = Math.log(Math.max(0.68, Math.min(1.45, g)));
      }
      // suavizar un poco la propia ganancia (evita "manchas") y aplicar la intensidad
      const sm = gaussianishBlur(raw, w, h, Math.max(1, Math.round(r / 3)));
      for (let i = 0; i < n; i++) gain[i] = Math.exp(sm[i] * opts.shade);
    }
  }

  // ------------------------------------------------ 2. fundir bordes
  // Luminosidad en escala logarítmica (corrección multiplicativa: conserva el
  // contraste y los oscuros como la barba) y color como desplazamiento aditivo
  // sin luminosidad.
  const wt = new Float32Array(n);
  const dLum = new Float32Array(n);
  const dC = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  let sw = 0;
  const gsum = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const a = alpha[i];
    if (a < 0.12 || valid[i] <= 0) continue;
    // banda del borde: máxima a mitad del difuminado, nula en el interior opaco
    let wi = a >= 0.985 ? 0 : 4 * a * (1 - a) + 0.15;
    if (!wi) continue;
    const g = gain[i];
    const lf = Lf[i] * g;
    const dl = Math.log((Ls[i] + 8) / (lf + 8));
    const cr = B[o] - Ls[i] - (F[o] * g - lf);
    const cg = B[o + 1] - Ls[i] - (F[o + 1] * g - lf);
    const cb = B[o + 2] - Ls[i] - (F[o + 2] * g - lf);
    // robustez: si la escena es muy distinta (pelo, fondo, gafas) no es piel
    // comparable y no debe teñir el rostro
    wi *= Math.exp(-((dl / 0.4) ** 2) - ((Math.abs(cr) + Math.abs(cg) + Math.abs(cb)) / 60) ** 2) * valid[i];
    if (wi < 1e-3) continue;
    wt[i] = wi;
    dLum[i] = dl;
    dC[0][i] = cr;
    dC[1][i] = cg;
    dC[2][i] = cb;
    sw += wi;
    gsum[0] += dl * wi;
    gsum[1] += cr * wi;
    gsum[2] += cg * wi;
    gsum[3] += cb * wi;
  }
  const lum = new Float32Array(n);
  const chroma = new Float32Array(n * 3);
  if (sw >= 2) {
    for (let c = 0; c < 4; c++) gsum[c] /= sw;
    const r = Math.max(2, Math.round(Math.max(w, h) * 0.16));
    const nw = gaussianishBlur(wt, w, h, r);
    let maxW = 0;
    for (let i = 0; i < n; i++) if (nw[i] > maxW) maxW = nw[i];
    // κ: lejos del borde manda la diferencia media global
    const kappa = maxW * 0.08 + 1e-6;
    const nl = normalizedBlur(dLum, wt, w, h, r, gsum[0], kappa);
    for (let i = 0; i < n; i++) lum[i] = Math.max(-0.7, Math.min(0.7, nl[i]));
    for (let c = 0; c < 3; c++) {
      const nd = normalizedBlur(dC[c], wt, w, h, r, gsum[c + 1], kappa);
      for (let i = 0; i < n; i++) chroma[i * 3 + c] = Math.max(-40, Math.min(40, nd[i]));
    }
  }
  return { fw, fh, w, h, gain, lum, chroma };
}

// ---------------------------------------------------------------------------
// 3. Nitidez
// ---------------------------------------------------------------------------

/** Energía media del laplaciano de la luminosidad, ponderada. */
function detailEnergy(px: Uint8ClampedArray, w: number, h: number, weight: Float32Array): number {
  let e = 0;
  let sw = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const wi = weight[i];
      if (wi <= 0) continue;
      const c = luma(px, i * 4);
      const lap = 4 * c - luma(px, (i - 1) * 4) - luma(px, (i + 1) * 4) - luma(px, (i - w) * 4) - luma(px, (i + w) * 4);
      e += Math.abs(lap) * wi;
      sw += wi;
    }
  }
  return sw > 0 ? e / sw : 0;
}

/**
 * Desenfoque (en px de la escena) que iguala la textura de la piel del rostro
 * con la de la escena. null si no se puede medir.
 */
export function estimateSceneBlur(face: HTMLCanvasElement, bg: CanvasImageSource, t: Transform, overlay: PlacedMask | null): number | null {
  const fw = face.width;
  const fh = face.height;
  // trabajar a la escala de la escena (1 px = 1 px del fondo), con un tope
  const k = Math.min(t.scale, 420 / Math.max(fw, fh));
  const w = Math.max(8, Math.round(fw * k));
  const h = Math.max(8, Math.round(fh * k));
  const down = k / t.scale; // < 1 si se redujo por el tope
  const { F, B, valid } = align(face, bg, t, overlay, w, h);
  const n = w * h;
  const Lf = new Float32Array(n);
  const Ls = new Float32Array(n);
  const core = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    Lf[i] = luma(F, i * 4);
    Ls[i] = luma(B, i * 4);
    core[i] = ss(0.9, 0.99, F[i * 4 + 3] / 255) * valid[i];
  }
  const skinF = weightedMedian(Lf, core);
  const skinS = weightedMedian(Ls, core);
  if (!skinF || !skinS) return null;
  const wt = new Float32Array(n);
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    wt[i] = core[i] * skinLike(Lf[i] / skinF) * skinLike(Ls[i] / skinS);
    if (wt[i] > 0.5) cnt++;
  }
  if (cnt < 150) return null;
  // la energía del detalle crece con el contraste: normalizar por la luz de la piel
  const target = detailEnergy(B, w, h, wt) / skinS;
  const c = createCanvas(w, h);
  const ctx = get2d(c, true);
  if (!('filter' in ctx)) return null;
  const src = createCanvas(w, h);
  get2d(src).putImageData(new ImageData(new Uint8ClampedArray(F), w, h), 0, 0);
  let prev = detailEnergy(F, w, h, wt) / skinF;
  if (prev <= target) return 0;
  const steps = [0.3, 0.5, 0.7, 0.9, 1.15, 1.4, 1.7, 2.0];
  let last = 0;
  for (const s of steps) {
    ctx.clearRect(0, 0, w, h);
    ctx.filter = `blur(${(s * down).toFixed(2)}px)`;
    ctx.drawImage(src, 0, 0);
    ctx.filter = 'none';
    const e = detailEnergy(ctx.getImageData(0, 0, w, h).data, w, h, wt) / skinF;
    if (e <= target) {
      // interpolar entre el paso anterior y este
      const f = prev > e ? (prev - target) / (prev - e) : 1;
      return last + (s - last) * Math.max(0, Math.min(1, f));
    }
    prev = e;
    last = s;
  }
  return steps[steps.length - 1];
}

/**
 * out = rostro·ganancia·e^(intensidad·Δlum) + intensidad·Δcolor, con un desenfoque
 * opcional para igualar la nitidez.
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
  const useField = !!field && field.fw === W && field.fh === H;
  let src: HTMLCanvasElement = face;
  if (useField) {
    const sctx = get2d(scratch, true);
    sctx.clearRect(0, 0, W, H);
    sctx.drawImage(face, 0, 0);
    const img = sctx.getImageData(0, 0, W, H);
    const px = img.data;
    const { w, h, lum, chroma, gain } = field!;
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
        const i00 = y0 * w + x0;
        const i10 = y0 * w + x1;
        const i01 = y1 * w + x0;
        const i11 = y1 * w + x1;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        const g = gain[i00] * w00 + gain[i10] * w10 + gain[i01] * w01 + gain[i11] * w11;
        const l = lum[i00] * w00 + lum[i10] * w10 + lum[i01] * w01 + lum[i11] * w11;
        const m = g * Math.exp(l * strength);
        for (let k = 0; k < 3; k++) {
          const v = chroma[i00 * 3 + k] * w00 + chroma[i10 * 3 + k] * w10 + chroma[i01 * 3 + k] * w01 + chroma[i11 * 3 + k] * w11;
          px[o + k] = px[o + k] * m + v * strength;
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
