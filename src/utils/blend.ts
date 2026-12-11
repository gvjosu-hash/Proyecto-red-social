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
  /** tono local de la escena: desplazamiento de color (3 floats por celda), ya con la intensidad */
  tint: Float32Array;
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

/**
 * Parecido de color con la piel de referencia (0..1), en el plano Cb/Cr: así
 * el fondo, la ropa o el pelo con la misma luminosidad que la piel no cuentan.
 */
export function skinChroma(r: number, g: number, b: number, ref: [number, number], sigma = 9): number {
  const cb = -0.1687 * r - 0.3313 * g + 0.5 * b;
  const cr = 0.5 * r - 0.4187 * g - 0.0813 * b;
  const d2 = (cb - ref[0]) ** 2 + (cr - ref[1]) ** 2;
  // la piel siempre es más roja que azul
  const gate = Math.min(1, Math.max(0, (cr - cb + 4) / 10));
  return Math.exp(-d2 / (2 * sigma * sigma)) * gate;
}

/** Cb/Cr medianos de los píxeles con peso. */
export function chromaRef(d: Uint8ClampedArray, wt: Float32Array): [number, number] | null {
  const cb = new Float32Array(wt.length);
  const cr = new Float32Array(wt.length);
  for (let i = 0; i < wt.length; i++) {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
    cb[i] = 128 + (-0.1687 * r - 0.3313 * g + 0.5 * b);
    cr[i] = 128 + (0.5 * r - 0.4187 * g - 0.0813 * b);
  }
  const a = weightedMedian(cb, wt);
  const c = weightedMedian(cr, wt);
  return a == null || c == null ? null : [a - 128, c - 128];
}

/** Mediana ponderada de valores 0..255 (histograma). */
export function weightedMedian(values: Float32Array, weights: Float32Array): number | null {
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
export const skinLike = (rel: number) => ss(0.5, 0.72, rel) * (1 - ss(1.12, 1.35, rel));

/** Convolución normalizada: media local de `v` con pesos `wt`; donde no hay pesos, `fallback`. */
export function normalizedBlur(v: Float32Array, wt: Float32Array, w: number, h: number, r: number, fallback: number, kappa: number): Float32Array {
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
  maxDim = 280,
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
  const tint = new Float32Array(n * 3);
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
      // y además con color de piel (fuera fondo, ropa o pelo de brillo parecido)
      const refCf = chromaRef(F, wf);
      const refCs = chromaRef(B, ws);
      for (let i = 0; i < n; i++) {
        if (refCf && wf[i] > 0) wf[i] *= skinChroma(F[i * 4], F[i * 4 + 1], F[i * 4 + 2], refCf, 12);
        if (refCs && ws[i] > 0) ws[i] *= skinChroma(B[i * 4], B[i * 4 + 1], B[i * 4 + 2], refCs, 12);
      }
      // radio ≈ 4 % del recorte: capta la sombra de la nariz, el lado iluminado o
      // un rubor, pero no los poros ni las arrugas
      const r = Math.max(2, Math.round(Math.max(w, h) * 0.04));
      let maxW = 0;
      for (let i = 0; i < n; i++) maxW = Math.max(maxW, wf[i], ws[i]);
      const kappa = maxW * 0.02 + 1e-6;
      const shF = normalizedBlur(Lf, wf, w, h, r, skinF, kappa);
      const shS = normalizedBlur(Ls, ws, w, h, r, skinS, kappa);
      // Tono ABSOLUTO local: en cada zona la piel del rostro toma la luminosidad y
      // el color que tiene la piel de la escena en esa misma zona (no solo el
      // patrón relativo): así se reproducen los cambios de tono reales, p. ej.
      // un lado más cálido, una mejilla sonrojada o una sombra azulada.
      const raw = new Float32Array(n);
      for (let i = 0; i < n; i++) raw[i] = Math.log(Math.max(0.5, Math.min(2, (shS[i] + 2) / (shF[i] + 2))));
      // suavizar un poco la propia ganancia (evita "manchas") y aplicar la intensidad
      const sm = gaussianishBlur(raw, w, h, Math.max(1, Math.round(r / 3)));
      for (let i = 0; i < n; i++) gain[i] = Math.exp(sm[i] * opts.shade);
      for (let c = 0; c < 3; c++) {
        const cf = new Float32Array(n);
        const cs = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          cf[i] = F[i * 4 + c] - Lf[i];
          cs[i] = B[i * 4 + c] - Ls[i];
        }
        const mf = normalizedBlur(cf, wf, w, h, r, 0, kappa);
        const ms = normalizedBlur(cs, ws, w, h, r, 0, kappa);
        const d = new Float32Array(n);
        for (let i = 0; i < n; i++) d[i] = Math.max(-45, Math.min(45, ms[i] - mf[i] * gain[i]));
        const dsm = gaussianishBlur(d, w, h, Math.max(1, Math.round(r / 3)));
        for (let i = 0; i < n; i++) tint[i * 3 + c] = dsm[i] * opts.shade;
      }
    }
  }

  // ------------------------------------------------ 2. fundir bordes (Poisson)
  // Condición de contorno: en la banda del difuminado, la corrección hace que
  // el rostro coincida EXACTAMENTE (en media local) con la escena. Dentro, la
  // corrección es la membrana armónica que interpola esos valores (Laplace = 0),
  // que es lo que hace la clonación de Poisson. Luminosidad en log (corrección
  // multiplicativa: conserva contraste y oscuros) y color aditivo.
  const small = Math.max(1, Math.round(Math.max(w, h) * 0.03));
  const faceW = new Float32Array(n);
  for (let i = 0; i < n; i++) faceW[i] = alpha[i] >= 0.2 ? alpha[i] : 0;
  const ch = (src: Uint8ClampedArray, k: number, mul: Float32Array | null) => {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = mul ? src[i * 4 + k] * mul[i] + tint[i * 3 + k] : src[i * 4 + k];
    return a;
  };
  const LfG = new Float32Array(n);
  for (let i = 0; i < n; i++) LfG[i] = Lf[i] * gain[i] + 0.299 * tint[i * 3] + 0.587 * tint[i * 3 + 1] + 0.114 * tint[i * 3 + 2];
  const fl = [LfG, ch(F, 0, gain), ch(F, 1, gain), ch(F, 2, gain)].map((a) => normalizedBlur(a, faceW, w, h, small, 0, 1e-6));
  const bl = [Ls, ch(B, 0, null), ch(B, 1, null), ch(B, 2, null)].map((a) => normalizedBlur(a, valid, w, h, small, 0, 1e-6));

  // referencias de piel para descartar rasgos (cejas, barba, gafas) en el contorno
  const coreW = new Float32Array(n);
  const coreS = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    coreW[i] = ss(0.85, 0.98, alpha[i]);
    coreS[i] = coreW[i] * valid[i];
  }
  const refF = weightedMedian(LfG, coreW) ?? 128;
  const refS = weightedMedian(Ls, coreS) ?? 128;
  const known = new Float32Array(n);
  const vals = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  let nKnown = 0;
  for (let i = 0; i < n; i++) {
    const a = alpha[i];
    // solo la parte exterior del difuminado: lo que de verdad toca la escena
    if (a < 0.15 || a >= 0.6 || valid[i] < 0.9) continue;
    if (skinLike(LfG[i] / refF) < 0.5 || skinLike(Ls[i] / refS) < 0.5) continue;
    const dl = Math.log((bl[0][i] + 8) / (fl[0][i] + 8));
    const cr = bl[1][i] - bl[0][i] - (fl[1][i] - fl[0][i]);
    const cg = bl[2][i] - bl[0][i] - (fl[2][i] - fl[0][i]);
    const cb = bl[3][i] - bl[0][i] - (fl[3][i] - fl[0][i]);
    // si la escena allí no es piel comparable (pelo, fondo, gafas, ropa), no
    // se usa como contorno: se interpola desde los vecinos
    if (Math.abs(dl) > 0.6 || Math.abs(cr) + Math.abs(cg) + Math.abs(cb) > 36) continue;
    known[i] = 1;
    vals[0][i] = dl;
    vals[1][i] = cr;
    vals[2][i] = cg;
    vals[3][i] = cb;
    nKnown++;
  }
  const lum = new Float32Array(n);
  const chroma = new Float32Array(n * 3);
  if (nKnown >= 20) {
    membrane(vals, known, w, h);
    for (let i = 0; i < n; i++) {
      lum[i] = Math.max(-0.8, Math.min(0.8, vals[0][i]));
      for (let c = 0; c < 3; c++) chroma[i * 3 + c] = Math.max(-50, Math.min(50, vals[c + 1][i]));
    }
  }
  return { fw, fh, w, h, gain, tint, lum, chroma };
}

/**
 * Rellena los valores desconocidos (known = 0) con una membrana suave que pasa
 * exactamente por los conocidos: "pull-push" multiescala como aproximación
 * inicial y Jacobi para dejarla armónica.
 */
export function membrane(vals: Float32Array[], known: Float32Array, w: number, h: number) {
  type Level = { w: number; h: number; wt: Float32Array; v: Float32Array[] };
  const nc = vals.length;
  const levels: Level[] = [{ w, h, wt: Float32Array.from(known), v: vals.map((a) => Float32Array.from(a)) }];
  // push: reducir a la mitad promediando con pesos
  while (levels[levels.length - 1].w > 2 || levels[levels.length - 1].h > 2) {
    const f = levels[levels.length - 1];
    const cw = Math.max(1, Math.ceil(f.w / 2));
    const chh = Math.max(1, Math.ceil(f.h / 2));
    const wt = new Float32Array(cw * chh);
    const v = Array.from({ length: nc }, () => new Float32Array(cw * chh));
    for (let y = 0; y < f.h; y++) {
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const wi = f.wt[i];
        if (wi <= 0) continue;
        const j = (y >> 1) * cw + (x >> 1);
        wt[j] += wi;
        for (let c = 0; c < nc; c++) v[c][j] += f.v[c][i] * wi;
      }
    }
    for (let j = 0; j < wt.length; j++) {
      if (wt[j] > 0) for (let c = 0; c < nc; c++) v[c][j] /= wt[j];
      wt[j] = Math.min(1, wt[j]);
    }
    levels.push({ w: cw, h: chh, wt, v });
  }
  // cima: lo que siga vacío toma la media global
  const top = levels[levels.length - 1];
  const mean = new Array(nc).fill(0);
  let mw = 0;
  for (let j = 0; j < top.wt.length; j++) {
    mw += top.wt[j];
    for (let c = 0; c < nc; c++) mean[c] += top.v[c][j] * top.wt[j];
  }
  for (let j = 0; j < top.wt.length; j++) {
    for (let c = 0; c < nc; c++) top.v[c][j] = top.wt[j] > 0 ? top.v[c][j] : mw > 0 ? mean[c] / mw : 0;
  }
  // pull: rellenar cada nivel con el más grueso (bilineal)
  for (let l = levels.length - 2; l >= 0; l--) {
    const f = levels[l];
    const g = levels[l + 1];
    for (let y = 0; y < f.h; y++) {
      const gy = Math.min(g.h - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
      const y0 = Math.floor(gy);
      const y1 = Math.min(g.h - 1, y0 + 1);
      const ty = gy - y0;
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const wi = f.wt[i];
        if (wi >= 1) continue;
        const gx = Math.min(g.w - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
        const x0 = Math.floor(gx);
        const x1 = Math.min(g.w - 1, x0 + 1);
        const tx = gx - x0;
        for (let c = 0; c < nc; c++) {
          const a = g.v[c];
          const coarse =
            (a[y0 * g.w + x0] * (1 - tx) + a[y0 * g.w + x1] * tx) * (1 - ty) + (a[y1 * g.w + x0] * (1 - tx) + a[y1 * g.w + x1] * tx) * ty;
          f.v[c][i] = wi * f.v[c][i] + (1 - wi) * coarse;
        }
      }
    }
  }
  // Jacobi en la resolución completa (solo en los desconocidos)
  const out = levels[0].v;
  const tmp = new Float32Array(w * h);
  for (let c = 0; c < nc; c++) {
    let a = out[c];
    for (let it = 0; it < 40; it++) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (known[i] > 0) {
            tmp[i] = a[i];
            continue;
          }
          let s = 0;
          let k = 0;
          if (x > 0) (s += a[i - 1]), k++;
          if (x < w - 1) (s += a[i + 1]), k++;
          if (y > 0) (s += a[i - w]), k++;
          if (y < h - 1) (s += a[i + w]), k++;
          tmp[i] = s / k;
        }
      }
      const sw = a;
      a = tmp.slice();
      tmp.set(sw);
    }
    vals[c].set(a);
  }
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
    const { w, h, lum, chroma, gain, tint } = field!;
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
          const tt = tint[i00 * 3 + k] * w00 + tint[i10 * 3 + k] * w10 + tint[i01 * 3 + k] * w01 + tint[i11 * 3 + k] * w11;
          px[o + k] = px[o + k] * m + tt * Math.exp(l * strength) + v * strength;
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
