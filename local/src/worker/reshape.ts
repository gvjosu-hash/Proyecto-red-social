// Adaptar la forma de la cara de la escena a la del usuario.
//
// El modelo de intercambio cambia los rasgos (ojos, nariz, boca, piel) pero respeta
// la geometría de la cara de la escena: contorno, largo y ancho, posición de la
// nariz y de la boca. Aquí se mide esa geometría con 106 puntos faciales, se
// calcula una forma intermedia entre la de la escena y la del usuario (medida en
// sus fotos) y se deforma suavemente la escena hacia ella ANTES del intercambio.
// La deformación es de mínimos cuadrados móviles (MLS afín) con un anillo de
// puntos fijos alrededor de la cara: lejos de ella no se mueve nada.
import type { Pt, RGBImage } from "./imaging";

export type Shape = Float64Array; // 106 × (x, y)

const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);
// Índices de los 106 puntos (formato InsightFace 2d106)
const CONTOUR = range(0, 33);
const L_EYE = range(33, 43);
const R_EYE = range(87, 97);
const L_BROW = range(43, 52);
const R_BROW = range(97, 106);
const NOSE = range(72, 87);
const MOUTH = range(52, 72);
const NOSE_TIP = 86;

export const LMK_SIZE = 192;

/** Transformación imagen → recorte de 192 px que espera el modelo (como InsightFace). */
export function landmarkCrop(bbox: [number, number, number, number]) {
  const [x0, y0, x1, y1] = bbox;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const s = LMK_SIZE / (Math.max(x1 - x0, y1 - y0) * 1.5);
  return { m: [s, 0, LMK_SIZE / 2 - s * cx, 0, s, LMK_SIZE / 2 - s * cy] as [number, number, number, number, number, number], s, cx, cy };
}

/** Salida del modelo (212 valores en [-1, 1] del recorte) → puntos en la imagen. */
export function decodeLandmarks(pred: Float32Array, crop: { s: number; cx: number; cy: number }): Shape {
  const L = new Float64Array(212);
  for (let i = 0; i < 106; i++) {
    L[2 * i] = ((pred[2 * i] + 1) * (LMK_SIZE / 2) - LMK_SIZE / 2) / crop.s + crop.cx;
    L[2 * i + 1] = ((pred[2 * i + 1] + 1) * (LMK_SIZE / 2) - LMK_SIZE / 2) / crop.s + crop.cy;
  }
  return L;
}

const centroid = (L: Shape, idx: number[]): Pt => {
  let x = 0, y = 0;
  for (const i of idx) (x += L[2 * i]), (y += L[2 * i + 1]);
  return [x / idx.length, y / idx.length];
};

/** Similitud que lleva los centros de los ojos (a0, a1) a (b0, b1), como números complejos. */
function eyeSimilarity(a0: Pt, a1: Pt, b0: Pt, b1: Pt) {
  const dx = a1[0] - a0[0], dy = a1[1] - a0[1], ex = b1[0] - b0[0], ey = b1[1] - b0[1];
  const den = dx * dx + dy * dy;
  const sr = (ex * dx + ey * dy) / den, si = (ey * dx - ex * dy) / den; // s = (b1−b0)/(a1−a0)
  const tx = b0[0] - (sr * a0[0] - si * a0[1]), ty = b0[1] - (sr * a0[1] + si * a0[0]);
  return {
    point: (x: number, y: number): Pt => [sr * x - si * y + tx, sr * y + si * x + ty],
    vector: (x: number, y: number): Pt => [sr * x - si * y, sr * y + si * x],
  };
}

function mapShape(L: Shape, f: (x: number, y: number) => Pt): Shape {
  const out = new Float64Array(L.length);
  for (let i = 0; i < L.length; i += 2) [out[i], out[i + 1]] = f(L[i], L[i + 1]);
  return out;
}

/** Forma en un marco común: ojos en (−1, 0) y (1, 0). */
export function canonical(L: Shape): Shape {
  return mapShape(L, eyeSimilarity(centroid(L, L_EYE), centroid(L, R_EYE), [-1, 0], [1, 0]).point);
}

/** Giro lateral aproximado: desplazamiento horizontal de la punta de la nariz, en distancias entre ojos. */
export function yawOf(L: Shape): number {
  const C = canonical(L);
  return Math.abs(C[2 * NOSE_TIP]) / 2;
}

/**
 * Forma de referencia del usuario: media de sus fotos de frente (si no hay
 * ninguna claramente de frente, la menos girada).
 */
export function userShape(shapes: Shape[]): Shape | null {
  if (!shapes.length) return null;
  const withYaw = shapes.map((L) => ({ L, yaw: yawOf(L) }));
  let use = withYaw.filter((s) => s.yaw < 0.12);
  if (!use.length) use = [withYaw.reduce((a, b) => (b.yaw < a.yaw ? b : a))];
  const out = new Float64Array(212);
  for (const { L } of use) {
    const C = canonical(L);
    for (let i = 0; i < 212; i++) out[i] += C[i] / use.length;
  }
  return out;
}

/**
 * Forma objetivo en la escena: el contorno y la nariz se acercan punto a punto a
 * los del usuario; ojos, cejas y boca solo cambian de posición (conservan su
 * forma, que es la expresión de la escena). En caras muy giradas el contorno no
 * es comparable con unas fotos de frente, así que el efecto se va apagando.
 * Devuelve el desplazamiento en el marco común (para poder suavizarlo entre
 * fotogramas) o null si no hay que tocar nada.
 */
export function shapeDelta(scene: Shape, user: Shape, strength: number): Shape | null {
  const k = strength * Math.min(1, Math.max(0, (0.4 - yawOf(scene)) / 0.28));
  if (k <= 0.01) return null;
  const S = canonical(scene);
  const D = new Float64Array(212);
  // Ojos en y = 0, boca en y ≈ 1,1: el contorno cambia sobre todo en mandíbula y
  // mentón; a la altura de los ojos (sienes, pelo) casi nada, para no estirar el pelo.
  for (const i of CONTOUR) {
    const w = Math.min(1, Math.max(0, (S[2 * i + 1] - 0.15) / 0.75));
    D[2 * i] = k * w * (user[2 * i] - S[2 * i]);
    D[2 * i + 1] = k * w * (user[2 * i + 1] - S[2 * i + 1]);
  }
  for (const i of NOSE) {
    D[2 * i] = k * (user[2 * i] - S[2 * i]);
    D[2 * i + 1] = k * (user[2 * i + 1] - S[2 * i + 1]);
  }
  for (const idx of [L_EYE, R_EYE, L_BROW, R_BROW, MOUTH]) {
    const [ux, uy] = centroid(user, idx), [sx, sy] = centroid(S, idx);
    for (const i of idx) (D[2 * i] = k * (ux - sx)), (D[2 * i + 1] = k * (uy - sy));
  }
  // Ningún punto se mueve más del 11 % de la distancia entre ojos: con caras muy
  // distintas se acerca a la forma del usuario sin deformar la escena.
  const MAX = 0.22;
  for (let i = 0; i < 212; i += 2) {
    const m = Math.hypot(D[i], D[i + 1]);
    if (m > MAX) (D[i] *= MAX / m), (D[i + 1] *= MAX / m);
  }
  return D;
}

/** Aplica un desplazamiento del marco común a la forma de la escena. */
export function applyDelta(scene: Shape, D: Shape): Shape {
  const toImg = eyeSimilarity([-1, 0], [1, 0], centroid(scene, L_EYE), centroid(scene, R_EYE)).vector;
  const T = new Float64Array(212);
  for (let i = 0; i < 212; i += 2) {
    const [dx, dy] = toImg(D[i], D[i + 1]);
    T[i] = scene[i] + dx;
    T[i + 1] = scene[i + 1] + dy;
  }
  return T;
}

/** Puntos de control: los 106 + un anillo fijo alrededor de la cara. */
function controls(src: Shape, dst: Shape, bbox: [number, number, number, number]) {
  const [x0, y0, x1, y1] = bbox;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, R = Math.max(x1 - x0, y1 - y0);
  const ring = 24, n = 106 + ring;
  const p = new Float64Array(2 * n), q = new Float64Array(2 * n);
  p.set(src);
  q.set(dst);
  for (let i = 0; i < ring; i++) {
    const a = (2 * Math.PI * i) / ring;
    p[212 + 2 * i] = q[212 + 2 * i] = cx + 1.15 * R * Math.cos(a);
    p[213 + 2 * i] = q[213 + 2 * i] = cy + 1.15 * R * Math.sin(a);
  }
  return { p, q, n, cx, cy, R };
}

/** MLS afín: lleva el punto v según los pares p → q. */
function mls(p: Float64Array, q: Float64Array, n: number, vx: number, vy: number): Pt {
  let ws = 0, px = 0, py = 0, qx = 0, qy = 0;
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const dx = p[2 * i] - vx, dy = p[2 * i + 1] - vy;
    const wi = 1 / (dx * dx + dy * dy + 1e-6);
    w[i] = wi;
    ws += wi;
    px += wi * p[2 * i]; py += wi * p[2 * i + 1];
    qx += wi * q[2 * i]; qy += wi * q[2 * i + 1];
  }
  px /= ws; py /= ws; qx /= ws; qy /= ws;
  let a = 0, b = 0, d = 0, e00 = 0, e01 = 0, e10 = 0, e11 = 0;
  for (let i = 0; i < n; i++) {
    const hx = p[2 * i] - px, hy = p[2 * i + 1] - py, gx = q[2 * i] - qx, gy = q[2 * i + 1] - qy, wi = w[i];
    a += wi * hx * hx; b += wi * hx * hy; d += wi * hy * hy;
    e00 += wi * hx * gx; e01 += wi * hx * gy; e10 += wi * hy * gx; e11 += wi * hy * gy;
  }
  const det = a * d - b * b || 1e-12;
  // A = (PᵀP)⁻¹ PᵀQ
  const A00 = (d * e00 - b * e10) / det, A01 = (d * e01 - b * e11) / det;
  const A10 = (-b * e00 + a * e10) / det, A11 = (-b * e01 + a * e11) / det;
  const ux = vx - px, uy = vy - py;
  return [ux * A00 + uy * A10 + qx, ux * A01 + uy * A11 + qy];
}

/**
 * Deforma la imagen para que los puntos `src` queden en `dst`. Solo cambia un
 * cuadrado alrededor de la cara; el resto se copia tal cual. Devuelve también
 * la función que lleva un punto de la imagen original a la deformada.
 */
export function warpFace(img: RGBImage, src: Shape, dst: Shape, bbox: [number, number, number, number]) {
  const { p, q, n, cx, cy, R } = controls(src, dst, bbox);
  const { width: W, height: H, data } = img;
  const X0 = Math.max(0, Math.floor(cx - 1.2 * R)), Y0 = Math.max(0, Math.floor(cy - 1.2 * R));
  const X1 = Math.min(W, Math.ceil(cx + 1.2 * R)), Y1 = Math.min(H, Math.ceil(cy + 1.2 * R));
  const out: RGBImage = { width: W, height: H, data: new Uint8ClampedArray(data) };
  // mapa inverso (destino → origen) en una rejilla de 4 px, interpolado
  const STEP = 4;
  const gw = Math.ceil((X1 - X0) / STEP) + 1, gh = Math.ceil((Y1 - Y0) / STEP) + 1;
  const gx = new Float32Array(gw * gh), gy = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++)
    for (let i = 0; i < gw; i++) {
      const [sx, sy] = mls(q, p, n, X0 + i * STEP, Y0 + j * STEP);
      gx[j * gw + i] = sx;
      gy[j * gw + i] = sy;
    }
  for (let y = Y0; y < Y1; y++) {
    const fj = (y - Y0) / STEP, j0 = Math.min(gh - 2, Math.floor(fj)), ty = fj - j0;
    for (let x = X0; x < X1; x++) {
      const fi = (x - X0) / STEP, i0 = Math.min(gw - 2, Math.floor(fi)), tx = fi - i0;
      const k = j0 * gw + i0;
      const sx = (gx[k] * (1 - tx) + gx[k + 1] * tx) * (1 - ty) + (gx[k + gw] * (1 - tx) + gx[k + gw + 1] * tx) * ty;
      const sy = (gy[k] * (1 - tx) + gy[k + 1] * tx) * (1 - ty) + (gy[k + gw] * (1 - tx) + gy[k + gw + 1] * tx) * ty;
      const x0 = Math.min(W - 2, Math.max(0, Math.floor(sx))), y0 = Math.min(H - 2, Math.max(0, Math.floor(sy)));
      const fx = Math.min(1, Math.max(0, sx - x0)), fy = Math.min(1, Math.max(0, sy - y0));
      const o = (y * W + x) * 4, a = (y0 * W + x0) * 4, b = a + 4, c = a + W * 4, d = c + 4;
      for (let ch = 0; ch < 3; ch++)
        out.data[o + ch] = (data[a + ch] * (1 - fx) + data[b + ch] * fx) * (1 - fy) + (data[c + ch] * (1 - fx) + data[d + ch] * fx) * fy;
    }
  }
  return { image: out, forward: (pt: Pt): Pt => mls(p, q, n, pt[0], pt[1]) };
}
