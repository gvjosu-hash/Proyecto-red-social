/**
 * Matemática de color para la igualación de piel.
 *
 * Todo el trabajo de color se hace en CIE L*a*b* (iluminante D65), que separa la
 * luminancia (L) de la crominancia (a = verde↔magenta, b = azul↔amarillo). Eso
 * permite transferir el tono de piel de forma perceptualmente uniforme con el
 * método de Reinhard et al. (2001): igualar media y desviación estándar de cada
 * canal entre la región origen (rostro) y la región destino (piel del fondo).
 */
import type { Adjustments, LabStats } from '../types';

// ---------------------------------------------------------------------------
// sRGB <-> lineal (tablas de consulta para que el bucle por píxel sea barato)
// ---------------------------------------------------------------------------

const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

const LIN_LUT_SIZE = 4096;
const LINEAR_TO_SRGB = new Float32Array(LIN_LUT_SIZE + 1);
for (let i = 0; i <= LIN_LUT_SIZE; i++) {
  const c = i / LIN_LUT_SIZE;
  LINEAR_TO_SRGB[i] = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** lineal (0..1, se recorta) -> sRGB 0..1 */
export function linearToSrgb(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return LINEAR_TO_SRGB[(v * LIN_LUT_SIZE + 0.5) | 0];
}

// Blanco de referencia D65
const XN = 0.95047;
const YN = 1.0;
const ZN = 1.08883;
const EPS = 0.008856;
const KAPPA = 7.787;

function fLab(t: number): number {
  return t > EPS ? Math.cbrt(t) : KAPPA * t + 16 / 116;
}

function fLabInv(f: number): number {
  const f3 = f * f * f;
  return f3 > EPS ? f3 : (f - 16 / 116) / KAPPA;
}

/** sRGB 8 bits -> Lab. Escribe en `out[o..o+2]`. */
export function rgb8ToLab(r8: number, g8: number, b8: number, out: Float32Array, o: number): void {
  const r = SRGB_TO_LINEAR[r8];
  const g = SRGB_TO_LINEAR[g8];
  const b = SRGB_TO_LINEAR[b8];
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / XN;
  const y = (0.2126729 * r + 0.7151522 * g + 0.072175 * b) / YN;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / ZN;
  const fx = fLab(x);
  const fy = fLab(y);
  const fz = fLab(z);
  out[o] = 116 * fy - 16;
  out[o + 1] = 500 * (fx - fy);
  out[o + 2] = 200 * (fy - fz);
}

/** Lab -> RGB lineal (sin recortar). Escribe en `out[0..2]`. */
export function labToLinear(L: number, a: number, b: number, out: Float32Array): void {
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const x = fLabInv(fx) * XN;
  const y = fLabInv(fy) * YN;
  const z = fLabInv(fz) * ZN;
  out[0] = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  out[1] = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  out[2] = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
}

/** Convierte un buffer RGBA completo a Lab (3 floats por píxel). */
export function rgbaToLab(data: Uint8ClampedArray, pixelCount: number): Float32Array {
  const lab = new Float32Array(pixelCount * 3);
  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    rgb8ToLab(data[p], data[p + 1], data[p + 2], lab, i * 3);
  }
  return lab;
}

// ---------------------------------------------------------------------------
// Estadísticas y transferencia de Reinhard
// ---------------------------------------------------------------------------

/**
 * Media y desviación estándar ponderadas por canal.
 * `weights` (opcional) da la importancia de cada píxel (p. ej. alfa de la máscara).
 */
export function labStats(lab: Float32Array, weights?: Float32Array | null): LabStats | null {
  const n = lab.length / 3;
  let wSum = 0;
  const m = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i] : 1;
    if (w <= 0) continue;
    wSum += w;
    m[0] += lab[i * 3] * w;
    m[1] += lab[i * 3 + 1] * w;
    m[2] += lab[i * 3 + 2] * w;
  }
  if (wSum <= 1e-6) return null;
  m[0] /= wSum;
  m[1] /= wSum;
  m[2] /= wSum;
  const v = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i] : 1;
    if (w <= 0) continue;
    for (let c = 0; c < 3; c++) {
      const d = lab[i * 3 + c] - m[c];
      v[c] += d * d * w;
    }
  }
  return {
    mean: [m[0], m[1], m[2]],
    std: [Math.sqrt(v[0] / wSum), Math.sqrt(v[1] / wSum), Math.sqrt(v[2] / wSum)],
  };
}

/** Transferencia lineal por canal: out = in * scale + offset */
export interface LabTransfer {
  scale: [number, number, number];
  offset: [number, number, number];
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Transferencia de color de Reinhard en Lab:
 *   out = (in - μ_origen) · (σ_destino / σ_origen) + μ_destino
 * mezclada con `strength` (0..1). En modo 'patch' (muestras pequeñas con el
 * cuentagotas) la σ es ruidosa, así que el factor de escala se limita mucho y
 * domina el desplazamiento de medias; en modo 'global' se permite más rango.
 */
export function computeTransfer(
  src: LabStats,
  tgt: LabStats,
  mode: 'patch' | 'global',
  strength: number,
): LabTransfer {
  const [lo, hi] = mode === 'patch' ? [0.85, 1.18] : [0.5, 2];
  const scale: [number, number, number] = [1, 1, 1];
  const offset: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const k = src.std[c] > 1e-3 ? clamp(tgt.std[c] / src.std[c], lo, hi) : 1;
    const fullOffset = tgt.mean[c] - src.mean[c] * k;
    scale[c] = 1 + strength * (k - 1);
    offset[c] = strength * fullOffset;
  }
  return { scale, offset };
}

/** Diferencia de color perceptual ΔE (CIE76) entre dos medias Lab. */
export function deltaE(a: LabStats, b: LabStats): number {
  const dl = a.mean[0] - b.mean[0];
  const da = a.mean[1] - b.mean[1];
  const db = a.mean[2] - b.mean[2];
  return Math.sqrt(dl * dl + da * da + db * db);
}

/** Lab medio -> color CSS, para mostrar muestras en la interfaz. */
export function labToCss(stats: LabStats | null): string {
  if (!stats) return 'transparent';
  const tmp = new Float32Array(3);
  labToLinear(stats.mean[0], stats.mean[1], stats.mean[2], tmp);
  const r = Math.round(linearToSrgb(tmp[0]) * 255);
  const g = Math.round(linearToSrgb(tmp[1]) * 255);
  const b = Math.round(linearToSrgb(tmp[2]) * 255);
  return `rgb(${r}, ${g}, ${b})`;
}

// ---------------------------------------------------------------------------
// Ruido / grano (determinista: no "parpadea" al mover otros sliders)
// ---------------------------------------------------------------------------

function hash2(x: number, y: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Ruido aproximadamente gaussiano centrado en 0 (σ ≈ 0.5). */
function gaussHash(x: number, y: number): number {
  return hash2(x, y) + hash2(x + 7919, y - 104729) + hash2(x - 1299709, y + 15485863) - 1.5;
}

/** Ruido de valor con interpolación bilineal; `cell` = tamaño del grano en píxeles. */
function grainNoise(x: number, y: number, cell: number): number {
  if (cell <= 1.0001) return gaussHash(x, y);
  const gx = x / cell;
  const gy = y / cell;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const tx = gx - x0;
  const ty = gy - y0;
  const n00 = gaussHash(x0, y0);
  const n10 = gaussHash(x0 + 1, y0);
  const n01 = gaussHash(x0, y0 + 1);
  const n11 = gaussHash(x0 + 1, y0 + 1);
  const a = n00 + (n10 - n00) * tx;
  const b = n01 + (n11 - n01) * tx;
  // compensar la pérdida de varianza al interpolar
  return (a + (b - a) * ty) * 1.6;
}

// ---------------------------------------------------------------------------
// Pipeline completo por píxel
// ---------------------------------------------------------------------------

export interface ProcessInput {
  width: number;
  height: number;
  lab: Float32Array;
  mask: Float32Array;
  transfer: LabTransfer | null;
  adjustments: Adjustments;
  /** tamaño de celda de grano en píxeles del recorte */
  grainCell: number;
  out: Uint8ClampedArray;
}

/**
 * Aplica: transferencia Lab -> exposición/temperatura/tinte (en lineal) ->
 * brillo/contraste/saturación (en sRGB) -> grano. El alfa de salida es la máscara.
 */
export function processFacePixels(p: ProcessInput): void {
  const { width, height, lab, mask, transfer, adjustments: adj, grainCell, out } = p;
  const lin = new Float32Array(3);

  const expMul = Math.pow(2, adj.exposure);
  const t = adj.temperature / 100;
  const tn = adj.tint / 100;
  // Temperatura: cálido sube rojo y baja azul. Tinte: + = magenta (baja verde).
  const rMul = expMul * (1 + 0.22 * t) * (1 + 0.06 * tn);
  const gMul = expMul * (1 + 0.04 * t) * (1 - 0.16 * tn);
  const bMul = expMul * (1 - 0.3 * t) * (1 + 0.06 * tn);

  const bright = (adj.brightness / 100) * 0.25;
  const c = adj.contrast / 100;
  const contrast = c >= 0 ? 1 + c * 1.5 : 1 + c;
  const sat = 1 + adj.saturation / 100;
  const grainAmt = (adj.grain / 100) * 0.22;

  const sL = transfer ? transfer.scale[0] : 1;
  const sA = transfer ? transfer.scale[1] : 1;
  const sB = transfer ? transfer.scale[2] : 1;
  const oL = transfer ? transfer.offset[0] : 0;
  const oA = transfer ? transfer.offset[1] : 0;
  const oB = transfer ? transfer.offset[2] : 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i * 4;
      const m = mask[i];
      if (m <= 0.002) {
        out[o + 3] = 0;
        continue;
      }
      const L = lab[i * 3] * sL + oL;
      const A = lab[i * 3 + 1] * sA + oA;
      const B = lab[i * 3 + 2] * sB + oB;
      labToLinear(L, A, B, lin);

      let r = linearToSrgb(lin[0] * rMul);
      let g = linearToSrgb(lin[1] * gMul);
      let b = linearToSrgb(lin[2] * bMul);

      r = (r - 0.5) * contrast + 0.5 + bright;
      g = (g - 0.5) * contrast + 0.5 + bright;
      b = (b - 0.5) * contrast + 0.5 + bright;

      if (sat !== 1) {
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = luma + (r - luma) * sat;
        g = luma + (g - luma) * sat;
        b = luma + (b - luma) * sat;
      }

      if (grainAmt > 0) {
        const n = grainNoise(x, y, grainCell) * grainAmt;
        r += n;
        g += n;
        b += n;
      }

      out[o] = r * 255;
      out[o + 1] = g * 255;
      out[o + 2] = b * 255;
      out[o + 3] = m * 255;
    }
  }
}
