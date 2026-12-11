import type { FaceKeypoints, Transform, Vec2 } from '../types';
import { labStats, rgbaToLab } from './colorMath';
import { chromaRef, membrane, normalizedBlur, skinChroma, skinLike, weightedMedian } from './blend';
import { createCanvas, gaussianishBlur, get2d, type FaceLayer } from './imageProcessing';
import type { PlacedMask } from './segmentation';
import { affine, delaunay } from './warp';

/**
 * Modelo de tu cara a partir de varias fotos.
 *
 * 1. **Escaneo:** de cada foto se usan los 468 puntos 3D de MediaPipe. Se
 *    "frontalizan" (se giran a vista frontal con los ejes de los ojos y de
 *    frente-barbilla) y se promedian para obtener tu forma canónica.
 * 2. **Mapa UV:** esa forma se desenvuelve en un plano (proyección
 *    cilíndrica, para dar sitio a los laterales) y se triangula.
 * 3. **Textura:** cada foto se proyecta sobre el mapa. Cada triángulo se toma
 *    de las fotos que mejor lo ven (de frente y con más resolución), con
 *    transiciones suaves. Antes se le quita a cada foto su propia luz y
 *    sombra y se igualan los colores entre fotos, para que el modelo quede
 *    "neutro" (albedo).
 * 4. **Reproyección:** en la escena se detecta la cara en 3D (forma, giro y
 *    expresión) y el modelo se vuelve a envolver sobre esa geometría,
 *    dibujando de atrás hacia delante y solo lo que mira a la cámara.
 *    Después se aplican la luz de la escena y la fusión de bordes.
 */

const N = 468; // sin los puntos del iris
/** contorno interior de los labios: la boca abierta de la escena se ve a través */
const INNER_LIPS = new Set([78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95]);
const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

const LIPS = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
const EYE_R = [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7];
const EYE_L = [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249];
const BROW_R = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
const BROW_L = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];

/** 1 para lo bastante oscuro respecto a la piel como para ser vello (barba, cejas), 0 para piel. */
function darkness(rel: number) {
  const t = Math.min(1, Math.max(0, (rel - 0.42) / (0.72 - 0.42)));
  return 1 - t * t * (3 - 2 * t);
}

/** Rellena polígonos de puntos (con difuminado opcional) y devuelve el alfa 0..1. */
function polyMask(w: number, h: number, polys: Vec2[][], blur = 0, base?: Vec2[]): Float32Array {
  const c = createCanvas(w, h);
  const ctx = get2d(c, true);
  if (blur > 0) ctx.filter = `blur(${blur}px)`;
  ctx.fillStyle = '#fff';
  if (base) {
    ctx.beginPath();
    base.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.fill();
    ctx.globalCompositeOperation = 'destination-out';
  }
  for (const poly of polys) {
    ctx.beginPath();
    poly.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.fill();
  }
  const d = ctx.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + 3] / 255;
  return out;
}

export interface ModelPhoto {
  image: HTMLImageElement;
  kp: FaceKeypoints;
  /** máscara "qué conservar" (sin pelo ni fondo), en coordenadas de la foto */
  keep?: PlacedMask | null;
}

export interface FaceModel {
  size: number;
  /** coordenadas UV de cada punto, en px de la textura */
  uv: Vec2[];
  tris: [number, number, number][];
  /**
   * Textura SIN color: solo la luminosidad (detalle, rasgos, barba). La piel es
   * gris neutro; únicamente labios y ojos guardan su color *relativo* a tu piel.
   * El color se pone al montar, a partir de la piel de la escena.
   */
  texture: HTMLCanvasElement;
  /** textura original con tu color (referencia) */
  colorTexture: HTMLCanvasElement;
  /** fotos que aportaron al modelo */
  used: number;
  /** fracción del rostro vista directamente por alguna foto (0..1) */
  coverage: number;
  /** tu forma canónica (frontal, unidad = distancia entre los ojos) */
  canon: V3[];
  /** 0..1 por punto: cuánto puede imponerse tu forma (0 en el contorno, menos en la boca) */
  shapeWeight: Float32Array;
}

type V3 = [number, number, number];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

const pts3 = (kp: FaceKeypoints): V3[] => kp.points.slice(0, N).map((p, i) => [p[0], p[1], kp.z[i] ?? 0]);

/** Gira la cara a vista frontal; unidad = distancia entre los extremos de los ojos. */
function frontalize(p: V3[]): V3[] {
  const X = norm3(sub3(p[263], p[33]));
  const down = sub3(p[152], p[10]);
  const Z = norm3(cross3(X, down));
  const Y = cross3(Z, X);
  const c: V3 = [(p[33][0] + p[263][0]) / 2, (p[33][1] + p[263][1]) / 2, (p[33][2] + p[263][2]) / 2];
  const s = Math.hypot(...sub3(p[263], p[33])) || 1;
  return p.map((q) => {
    const d = sub3(q, c);
    return [dot3(d, X) / s, dot3(d, Y) / s, dot3(d, Z) / s];
  });
}

const area2 = (a: Vec2, b: Vec2, c: Vec2) => ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
const area3 = (a: V3, b: V3, c: V3) => Math.hypot(...cross3(sub3(b, a), sub3(c, a))) / 2;

/**
 * Cuánto mira cada triángulo a la cámara (0..1; 0 si está de espaldas):
 * área proyectada / área real, con el signo de la orientación del mapa UV.
 */
function visibility(p: V3[], tris: [number, number, number][], uvSign: number[]): Float32Array {
  const v = new Float32Array(tris.length);
  tris.forEach(([i, j, k], t) => {
    const a3 = area3(p[i], p[j], p[k]);
    if (a3 <= 1e-9) return;
    const a2 = area2([p[i][0], p[i][1]], [p[j][0], p[j][1]], [p[k][0], p[k][1]]);
    v[t] = Math.max(0, Math.min(1, (a2 * uvSign[t]) / a3));
  });
  return v;
}

function pointInPoly(p: Vec2, poly: Vec2[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Dibuja un triángulo de `src` (coords s) en `ctx` (coords d) con transformación afín. */
function drawTri(ctx: CanvasRenderingContext2D, src: CanvasImageSource, sw: number, sh: number, s: Vec2[], d: Vec2[], grow = 0.7) {
  const m = affine(s[0], s[1], s[2], d[0], d[1], d[2]);
  if (!m) return;
  const bx0 = Math.max(0, Math.floor(Math.min(s[0][0], s[1][0], s[2][0])) - 2);
  const by0 = Math.max(0, Math.floor(Math.min(s[0][1], s[1][1], s[2][1])) - 2);
  const bx1 = Math.min(sw, Math.ceil(Math.max(s[0][0], s[1][0], s[2][0])) + 2);
  const by1 = Math.min(sh, Math.ceil(Math.max(s[0][1], s[1][1], s[2][1])) + 2);
  if (bx1 <= bx0 || by1 <= by0) return;
  const cx = (d[0][0] + d[1][0] + d[2][0]) / 3;
  const cy = (d[0][1] + d[1][1] + d[2][1]) / 3;
  ctx.save();
  ctx.beginPath();
  d.forEach((p, i) => {
    const dx = p[0] - cx;
    const dy = p[1] - cy;
    const l = Math.hypot(dx, dy) || 1;
    const x = p[0] + (dx / l) * grow;
    const y = p[1] + (dy / l) * grow;
    if (i) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  });
  ctx.closePath();
  ctx.clip();
  ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
  ctx.drawImage(src, bx0, by0, bx1 - bx0, by1 - by0, bx0, by0, bx1 - bx0, by1 - by0);
  ctx.restore();
}

/** Muestra bilineal de un mapa `w×w` en coordenadas de una textura `size×size`. */
function sampler(map: Float32Array, w: number, size: number) {
  const f = w / size;
  return (x: number, y: number) => {
    const fx = Math.min(w - 1, Math.max(0, (x + 0.5) * f - 0.5));
    const fy = Math.min(w - 1, Math.max(0, (y + 0.5) * f - 0.5));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(w - 1, x0 + 1);
    const y1 = Math.min(w - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    return (map[y0 * w + x0] * (1 - tx) + map[y0 * w + x1] * tx) * (1 - ty) + (map[y1 * w + x0] * (1 - tx) + map[y1 * w + x1] * tx) * ty;
  };
}

/** Rasteriza pesos por vértice (interpolados) en una rejilla w×w. */
function rasterWeights(uv: Vec2[], tris: [number, number, number][], vw: Float32Array, size: number, w: number): Float32Array {
  const out = new Float32Array(w * w);
  const f = w / size;
  for (const [i, j, k] of tris) {
    if (vw[i] <= 0 && vw[j] <= 0 && vw[k] <= 0) continue;
    const a: Vec2 = [uv[i][0] * f, uv[i][1] * f];
    const b: Vec2 = [uv[j][0] * f, uv[j][1] * f];
    const c: Vec2 = [uv[k][0] * f, uv[k][1] * f];
    const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(den) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const y1 = Math.min(w - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const l1 = ((b[1] - c[1]) * (px - c[0]) + (c[0] - b[0]) * (py - c[1])) / den;
        const l2 = ((c[1] - a[1]) * (px - c[0]) + (a[0] - c[0]) * (py - c[1])) / den;
        const l3 = 1 - l1 - l2;
        if (l1 < -0.02 || l2 < -0.02 || l3 < -0.02) continue;
        out[y * w + x] = Math.max(out[y * w + x], l1 * vw[i] + l2 * vw[j] + l3 * vw[k]);
      }
    }
  }
  return out;
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

export async function buildFaceModel(
  photos: ModelPhoto[],
  opts: { size?: number; onProgress?: (done: number, total: number) => void } = {},
): Promise<FaceModel | null> {
  const list = photos.filter((p) => p.kp.points.length >= N && p.kp.z?.length >= N);
  if (!list.length) return null;
  const size = opts.size ?? 1024;
  const WS = 256; // rejilla de pesos, luz y relleno

  // --- 1. forma canónica (promedio de las caras frontalizadas)
  const fronts = list.map((p) => frontalize(pts3(p.kp)));
  // la pose de cada foto: cuánto se ve de frente la nariz (para el orden y los pesos)
  const yaw = fronts.map((_, i) => {
    const p = pts3(list[i].kp);
    const X = norm3(sub3(p[263], p[33]));
    const down = sub3(p[152], p[10]);
    return Math.abs(norm3(cross3(X, down))[0]); // componente lateral de la normal de la cara
  });
  const canon: V3[] = fronts[0].map((_, i) => {
    let x = 0, y = 0, z = 0, sw = 0;
    fronts.forEach((f, k) => {
      const w = 1 / (0.15 + yaw[k]); // las fotos frontales describen mejor la forma
      x += f[i][0] * w;
      y += f[i][1] * w;
      z += f[i][2] * w;
      sw += w;
    });
    return [x / sw, y / sw, z / sw];
  });

  // --- 2. mapa UV (cilíndrico alrededor de un eje vertical detrás de la nariz)
  const zc = canon[1][2] + 1.3;
  const raw: Vec2[] = canon.map(([x, y, z]) => [Math.atan2(x, zc - z) * 1.3, y]);
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const [u, v] of raw) {
    u0 = Math.min(u0, u); v0 = Math.min(v0, v); u1 = Math.max(u1, u); v1 = Math.max(v1, v);
  }
  const margin = size * 0.04;
  const sc = (size - 2 * margin) / Math.max(u1 - u0, v1 - v0);
  const ou = (size - (u1 - u0) * sc) / 2;
  const ov = (size - (v1 - v0) * sc) / 2;
  const uv: Vec2[] = raw.map(([u, v]) => [ou + (u - u0) * sc, ov + (v - v0) * sc]);
  const ovalUv = FACE_OVAL.map((i) => uv[i]);
  const tris = delaunay(uv).filter(([i, j, k]) => {
    if (INNER_LIPS.has(i) && INNER_LIPS.has(j) && INNER_LIPS.has(k)) return false;
    const c: Vec2 = [(uv[i][0] + uv[j][0] + uv[k][0]) / 3, (uv[i][1] + uv[j][1] + uv[k][1]) / 3];
    return pointInPoly(c, ovalUv) && Math.abs(area2(uv[i], uv[j], uv[k])) > 0.5;
  });
  const uvSign = tris.map(([i, j, k]) => Math.sign(area2(uv[i], uv[j], uv[k])));

  // --- 3. textura: proyectar cada foto, quitarle su luz y mezclar
  const order = list.map((_, i) => i).sort((a, b) => yaw[a] - yaw[b]); // la más frontal primero = referencia de color
  const num = new Float32Array(size * size * 3);
  const den = new Float32Array(size * size);
  let ref: number[] | null = null;
  let used = 0;
  for (let n = 0; n < order.length; n++) {
    opts.onProgress?.(n, order.length);
    await tick();
    const photo = list[order[n]];
    const p3 = pts3(photo.kp);
    const vis = visibility(p3, tris, uvSign);

    // recorte de la foto alrededor de la cara (con la máscara sin pelo/fondo)
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (let i = 0; i < N; i++) {
      const [x, y] = photo.kp.points[i];
      bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y);
    }
    const pad = Math.max(bx1 - bx0, by1 - by0) * 0.08;
    const iw = photo.image.naturalWidth;
    const ih = photo.image.naturalHeight;
    const x0 = Math.max(0, Math.floor(bx0 - pad));
    const y0 = Math.max(0, Math.floor(by0 - pad));
    const rw = Math.min(iw, Math.ceil(bx1 + pad)) - x0;
    const rh = Math.min(ih, Math.ceil(by1 + pad)) - y0;
    if (rw < 16 || rh < 16) continue;
    const s = Math.min(1, 1600 / Math.max(rw, rh));
    const cw = Math.round(rw * s);
    const ch = Math.round(rh * s);
    const crop = createCanvas(cw, ch);
    const cctx = get2d(crop);
    cctx.imageSmoothingQuality = 'high';
    cctx.drawImage(photo.image, x0, y0, rw, rh, 0, 0, cw, ch);
    if (photo.keep) {
      const m = createCanvas(cw, ch);
      const mctx = get2d(m);
      mctx.fillStyle = '#fff';
      mctx.fillRect(0, 0, cw, ch);
      const kx = Math.round((photo.keep.x - x0) * s);
      const ky = Math.round((photo.keep.y - y0) * s);
      const kw = Math.round(photo.keep.w * s);
      const kh = Math.round(photo.keep.h * s);
      mctx.clearRect(kx, ky, kw, kh);
      mctx.drawImage(photo.keep.canvas, kx, ky, kw, kh);
      cctx.globalCompositeOperation = 'destination-in';
      cctx.drawImage(m, 0, 0);
      cctx.globalCompositeOperation = 'source-over';
    }
    const cp: Vec2[] = photo.kp.points.slice(0, N).map(([x, y]) => [(x - x0) * s, (y - y0) * s]);

    // peso por triángulo: de frente² × resolución, y por vértice (suave)
    const triW = new Float32Array(tris.length);
    tris.forEach(([i, j, k], t) => {
      if (vis[t] < 0.15) return;
      const density = Math.abs(area2(cp[i], cp[j], cp[k])) / Math.max(1e-6, Math.abs(area2(uv[i], uv[j], uv[k])));
      triW[t] = vis[t] * vis[t] * Math.sqrt(Math.min(1, density));
    });
    const vsum = new Float32Array(N);
    const vcnt = new Float32Array(N);
    tris.forEach((tr, t) => tr.forEach((i) => ((vsum[i] += triW[t]), (vcnt[i] += 1))));
    const vw = vsum.map((v, i) => (vcnt[i] ? v / vcnt[i] : 0));
    const wmap = rasterWeights(uv, tris, vw, size, WS);

    const tex = createCanvas(size, size);
    const tctx = get2d(tex, true);
    tctx.imageSmoothingQuality = 'high';
    tris.forEach(([i, j, k], t) => {
      if (triW[t] > 0) drawTri(tctx, crop, cw, ch, [cp[i], cp[j], cp[k]], [uv[i], uv[j], uv[k]]);
    });
    const px = tctx.getImageData(0, 0, size, size).data;

    // quitar la luz propia de la foto (a baja resolución) y medir su color
    const small = createCanvas(WS, WS);
    const sctx = get2d(small, true);
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(tex, 0, 0, WS, WS);
    const sp = sctx.getImageData(0, 0, WS, WS).data;
    const L = new Float32Array(WS * WS);
    const A = new Float32Array(WS * WS);
    for (let i = 0; i < L.length; i++) {
      L[i] = 0.299 * sp[i * 4] + 0.587 * sp[i * 4 + 1] + 0.114 * sp[i * 4 + 2];
      A[i] = sp[i * 4 + 3] > 200 && wmap[i] > 0.02 ? 1 : 0;
    }
    const med = weightedMedian(L, A);
    if (!med || med < 15) continue;
    const sw = new Float32Array(L.length);
    let maxW = 0;
    for (let i = 0; i < L.length; i++) {
      sw[i] = A[i] * skinLike(L[i] / med);
      maxW = Math.max(maxW, sw[i]);
    }
    const shading = normalizedBlur(L, sw, WS, WS, Math.round(WS * 0.05), med, maxW * 0.02 + 1e-6);
    const gain = new Float32Array(L.length);
    for (let i = 0; i < L.length; i++) gain[i] = Math.max(0.6, Math.min(1.7, med / shading[i]));
    const mean = [0, 0, 0];
    let msw = 0;
    for (let i = 0; i < L.length; i++) {
      const wi = sw[i] * wmap[i];
      if (wi <= 0) continue;
      for (let c = 0; c < 3; c++) mean[c] += sp[i * 4 + c] * gain[i] * wi;
      msw += wi;
    }
    if (msw <= 0) continue;
    for (let c = 0; c < 3; c++) mean[c] /= msw;
    if (!ref) ref = mean;
    const cs = mean.map((m, c) => Math.max(0.7, Math.min(1.4, ref![c] / Math.max(1, m))));

    // acumular con pesos ^4: domina la foto que mejor ve cada zona, con transiciones suaves
    const gw = sampler(wmap, WS, size);
    const gg = sampler(gain, WS, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        // los píxeles casi transparentes (borde de la máscara sin pelo) tienen
        // un color poco fiable: mejor que los cubra otra foto o el relleno
        const a = px[i * 4 + 3];
        if (a < 200) continue;
        const wv = gw(x, y);
        const w = wv * wv * wv * wv;
        if (w <= 1e-7) continue;
        const g = gg(x, y);
        num[i * 3] += px[i * 4] * g * cs[0] * w;
        num[i * 3 + 1] += px[i * 4 + 1] * g * cs[1] * w;
        num[i * 3 + 2] += px[i * 4 + 2] * g * cs[2] * w;
        den[i] += w;
      }
    }
    used++;
  }
  opts.onProgress?.(order.length, order.length);
  if (!used) return null;

  // --- máscara del rostro en el mapa UV
  const mc = createCanvas(size, size);
  const mctx = get2d(mc, true);
  mctx.fillStyle = '#fff';
  mctx.beginPath();
  for (const [i, j, k] of tris) {
    mctx.moveTo(uv[i][0], uv[i][1]);
    mctx.lineTo(uv[j][0], uv[j][1]);
    mctx.lineTo(uv[k][0], uv[k][1]);
    mctx.closePath();
  }
  mctx.fill();
  const mask = mctx.getImageData(0, 0, size, size).data;

  // --- rellenar lo que ninguna foto vio (membrana suave a baja resolución)
  const maxDen = den.reduce((m, v) => Math.max(m, v), 0);
  const thr = maxDen * 1e-4 + 1e-9;
  const vals = [new Float32Array(WS * WS), new Float32Array(WS * WS), new Float32Array(WS * WS)];
  const known = new Float32Array(WS * WS);
  const step = size / WS;
  let seen = 0;
  let inFace = 0;
  for (let i = 0; i < size * size; i++) {
    if (mask[i * 4 + 3] > 127) {
      inFace++;
      if (den[i] > thr) seen++;
    }
  }
  // media de cada celda de la rejilla y fracción vista
  const cnt = new Float32Array(WS * WS);
  const tot = new Float32Array(WS * WS);
  for (let y = 0; y < size; y++) {
    const cy = Math.min(WS - 1, Math.floor(y / step));
    for (let x = 0; x < size; x++) {
      const j = cy * WS + Math.min(WS - 1, Math.floor(x / step));
      const i = y * size + x;
      tot[j]++;
      if (den[i] > thr) {
        cnt[j]++;
        for (let c = 0; c < 3; c++) vals[c][j] += num[i * 3 + c] / den[i];
      }
    }
  }
  const rawKnown = new Float32Array(WS * WS);
  for (let j = 0; j < rawKnown.length; j++) {
    if (cnt[j] > 0) for (let c = 0; c < 3; c++) vals[c][j] /= cnt[j];
    rawKnown[j] = tot[j] > 0 && cnt[j] / tot[j] > 0.9 ? 1 : 0;
  }
  // erosionar: los píxeles pegados a lo quitado (pelo, fondo) suelen estar contaminados
  const er = gaussianishBlur(rawKnown, WS, WS, 2);
  for (let j = 0; j < known.length; j++) known[j] = er[j] > 0.97 ? 1 : 0;
  // color típico de tu piel (mediana sobre lo visto con luminosidad de piel)
  const lumK = new Float32Array(WS * WS);
  for (let j = 0; j < lumK.length; j++) lumK[j] = 0.299 * vals[0][j] + 0.587 * vals[1][j] + 0.114 * vals[2][j];
  const medK = weightedMedian(lumK, known) ?? 128;
  const skinW = new Float32Array(WS * WS);
  for (let j = 0; j < skinW.length; j++) skinW[j] = known[j] * skinLike(lumK[j] / medK) * (lumK[j] >= medK * 0.85 ? 1 : 0);
  const skin = [0, 0, 0];
  let skinSum = 0;
  for (let j = 0; j < skinW.length; j++) {
    if (skinW[j] <= 0) continue;
    for (let c = 0; c < 3; c++) skin[c] += vals[c][j] * skinW[j];
    skinSum += skinW[j];
  }
  for (let c = 0; c < 3; c++) skin[c] = skinSum > 0 ? skin[c] / skinSum : 128;
  // el relleno solo se apoya en piel (no en cejas, ojos ni barba, que lo oscurecerían)
  const skinKnown = new Float32Array(WS * WS);
  for (let j = 0; j < skinKnown.length; j++) skinKnown[j] = known[j] && lumK[j] >= medK * 0.82 && skinLike(lumK[j] / medK) > 0.5 ? 1 : 0;
  const nearKnown = gaussianishBlur(skinKnown, WS, WS, 8);
  const filled = vals.map((v) => Float32Array.from(v));
  membrane(filled, skinKnown, WS, WS);
  for (let j = 0; j < known.length; j++) if (!known[j]) for (let c = 0; c < 3; c++) vals[c][j] = filled[c][j];
  // lejos de lo visto, mejor el color de tu piel que prolongar sombras o restos de pelo
  for (let j = 0; j < known.length; j++) {
    if (known[j]) continue;
    const t = Math.min(1, nearKnown[j] / 0.35);
    for (let c = 0; c < 3; c++) vals[c][j] = vals[c][j] * t + skin[c] * (1 - t);
  }
  const fill = vals.map((v) => sampler(gaussianishBlur(v, WS, WS, 3), WS, size));
  // confianza suave: transición gradual entre lo visto y lo rellenado
  const confRaw = gaussianishBlur(known, WS, WS, 3);
  for (let j = 0; j < confRaw.length; j++) {
    const t = Math.min(1, Math.max(0, (confRaw[j] - 0.6) / 0.38));
    confRaw[j] = t * t * (3 - 2 * t);
  }
  const conf = sampler(confRaw, WS, size);

  const texture = createCanvas(size, size);
  const tctx = get2d(texture);
  const img = tctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const o = i * 4;
      img.data[o + 3] = mask[o + 3];
      const t = den[i] > thr ? conf(x, y) : 0;
      for (let c = 0; c < 3; c++) img.data[o + c] = (t > 0 ? (num[i * 3 + c] / den[i]) * t : 0) + fill[c](x, y) * (1 - t);
    }
  }
  tctx.putImageData(img, 0, 0);

  // --- versión sin color: el fondo o el pelo que se colaron en los bordes
  // ya no tiñen la piel; el color lo pondrá la escena
  // labios: color relativo a tu piel; ojos: su propio color (iris, blanco)
  const feat = polyMask(size, size, [LIPS.map((i) => uv[i])], size * 0.006);
  const eyes = polyMask(size, size, [EYE_R, EYE_L].map((poly) => poly.map((i) => uv[i])), size * 0.003);
  const skinLum = 0.299 * skin[0] + 0.587 * skin[1] + 0.114 * skin[2];
  const skinOff = [0, 1, 2].map((c) => skin[c] - skinLum);
  const gray = createCanvas(size, size);
  const gctx = get2d(gray);
  const gimg = gctx.createImageData(size, size);
  const src = img.data;
  const dst = gimg.data;
  for (let i = 0; i < size * size; i++) {
    const o = i * 4;
    const L = 0.299 * src[o] + 0.587 * src[o + 1] + 0.114 * src[o + 2];
    // el color relativo de los labios no se aplica a la barba que los rodea
    const f = feat[i] * (1 - darkness(L / skinLum));
    // vello oscuro (barba, cejas): conserva su propio color (algo atenuado)
    const dk = Math.max(darkness(L / skinLum) * 0.8, eyes[i]);
    for (let c = 0; c < 3; c++) dst[o + c] = L + f * (src[o + c] - L - skinOff[c]) + (1 - f) * dk * (src[o + c] - L);
    dst[o + 3] = src[o + 3];
  }
  gctx.putImageData(gimg, 0, 0);
  return { size, uv, tris, texture: gray, colorTexture: texture, used, coverage: inFace ? seen / inFace : 0, canon, shapeWeight: shapeWeights(canon) };
}

/** Distancia de un punto a un segmento (2D). */
function segDist(p: Vec2, a: Vec2, b: Vec2) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/**
 * Peso de "tu forma" por punto. El contorno sigue siempre a la escena (para que
 * encaje en su cabeza sin costuras); hacia dentro manda tu forma. La boca y los
 * párpados conservan más la expresión de la escena.
 */
function shapeWeights(canon: V3[]): Float32Array {
  const oval: Vec2[] = FACE_OVAL.map((i) => [canon[i][0], canon[i][1]]);
  const mc: Vec2 = [(canon[13][0] + canon[14][0] + canon[61][0] + canon[291][0]) / 4, (canon[13][1] + canon[14][1] + canon[61][1] + canon[291][1]) / 4];
  const mr = Math.hypot(canon[291][0] - canon[61][0], canon[291][1] - canon[61][1]) * 0.75 || 0.5;
  const w = new Float32Array(canon.length);
  canon.forEach(([x, y], i) => {
    let d = Infinity;
    for (let k = 0; k < oval.length; k++) d = Math.min(d, segDist([x, y], oval[k], oval[(k + 1) % oval.length]));
    const edge = ss(0.04, 0.32, d);
    const md = Math.hypot((x - mc[0]) / mr, (y - mc[1]) / (mr * 0.8));
    const mouth = 0.45 + 0.55 * ss(0.8, 1.5, md);
    w[i] = edge * mouth;
  });
  return w;
}

const ss = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Puntos de destino en la escena: la cara de la escena (pose, contorno,
 * expresión) mezclada con TU forma colocada en esa misma pose. Con
 * `fidelity` = 0 tu cara se deforma por completo a la de la escena; con 1
 * conserva tus proporciones (ojos, nariz, boca) y solo el borde se adapta.
 */
function targetPoints(model: FaceModel, kp: FaceKeypoints, fidelity: number): V3[] {
  const p = pts3(kp);
  if (fidelity <= 0 || !model.canon?.length) return p;
  const X = norm3(sub3(p[263], p[33]));
  const down = sub3(p[152], p[10]);
  const Z = norm3(cross3(X, down));
  const Y = cross3(Z, X);
  const c: V3 = [(p[33][0] + p[263][0]) / 2, (p[33][1] + p[263][1]) / 2, (p[33][2] + p[263][2]) / 2];
  const s = Math.hypot(...sub3(p[263], p[33])) || 1;
  const fs = frontalize(p);
  const cn = model.canon;
  const wt = model.shapeWeight;
  // ajuste de escala y desplazamiento de tu forma sobre la de la escena
  // (mínimos cuadrados sobre los puntos estables del interior)
  let sw = 0;
  const mc: V3 = [0, 0, 0];
  const mf: V3 = [0, 0, 0];
  for (let i = 0; i < N; i++) {
    const w = wt[i] > 0.5 ? 1 : 0.1;
    sw += w;
    for (let a = 0; a < 3; a++) {
      mc[a] += cn[i][a] * w;
      mf[a] += fs[i][a] * w;
    }
  }
  for (let a = 0; a < 3; a++) {
    mc[a] /= sw;
    mf[a] /= sw;
  }
  let num = 0;
  let den = 0;
  for (let i = 0; i < N; i++) {
    const w = wt[i] > 0.5 ? 1 : 0.1;
    for (let a = 0; a < 3; a++) {
      num += (cn[i][a] - mc[a]) * (fs[i][a] - mf[a]) * w;
      den += (cn[i][a] - mc[a]) ** 2 * w;
    }
  }
  const sc = den > 0 ? num / den : 1;
  return p.map((q, i) => {
    const w = fidelity * wt[i];
    if (w <= 0) return q;
    const m: V3 = [0, 0, 0];
    for (let a = 0; a < 3; a++) m[a] = fs[i][a] + w * (mf[a] + (cn[i][a] - mc[a]) * sc - fs[i][a]);
    return [c[0] + s * (m[0] * X[0] + m[1] * Y[0] + m[2] * Z[0]), c[1] + s * (m[0] * X[1] + m[1] * Y[1] + m[2] * Z[1]), c[2] + s * (m[0] * X[2] + m[1] * Y[2] + m[2] * Z[2])];
  });
}

// ---------------------------------------------------------------------------
// Reproyección sobre la escena
// ---------------------------------------------------------------------------

export interface ModelRender {
  canvas: HTMLCanvasElement;
  /** esquina de la región en la escena y px del lienzo por px de la escena */
  x0: number;
  y0: number;
  k: number;
  /** ancho de la cara en px del lienzo */
  faceWidth: number;
}

export function renderModel(
  model: FaceModel,
  sceneKp: FaceKeypoints,
  W: number,
  H: number,
  maxDim = 1200,
  fidelity = 0.6,
  scene?: CanvasImageSource,
  occlusion?: PlacedMask | null,
): ModelRender | null {
  if (sceneKp.points.length < N || !sceneKp.z || sceneKp.z.length < N) return null;
  const tp = targetPoints(model, sceneKp, fidelity);
  const kp: FaceKeypoints = { ...sceneKp, points: tp.map(([x, y]) => [x, y] as Vec2), z: tp.map((q) => q[2]) };
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (let i = 0; i < N; i++) {
    const [x, y] = kp.points[i];
    bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y);
  }
  const pad = Math.max(bx1 - bx0, by1 - by0) * 0.05;
  const x0 = Math.max(0, Math.floor(bx0 - pad));
  const y0 = Math.max(0, Math.floor(by0 - pad));
  const rw = Math.min(W, Math.ceil(bx1 + pad)) - x0;
  const rh = Math.min(H, Math.ceil(by1 + pad)) - y0;
  if (rw < 8 || rh < 8) return null;
  // hasta 2× la resolución de la escena: bordes más suaves al componer
  const k = Math.min(2, maxDim / Math.max(rw, rh));
  const cw = Math.max(1, Math.round(rw * k));
  const ch = Math.max(1, Math.round(rh * k));
  const canvas = createCanvas(cw, ch);
  const ctx = get2d(canvas, true);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const { uv, tris, texture, size } = model;
  const p3 = pts3(kp);
  const uvSign = tris.map(([i, j, k2]) => Math.sign(area2(uv[i], uv[j], uv[k2])));
  const vis = visibility(p3, tris, uvSign);
  const d: Vec2[] = kp.points.slice(0, N).map(([x, y]) => [(x - x0) * k, (y - y0) * k]);
  // de atrás hacia delante (z mayor = más lejos)
  const order = tris
    .map((t, idx) => ({ t, idx, z: (p3[t[0]][2] + p3[t[1]][2] + p3[t[2]][2]) / 3 }))
    .filter((o) => vis[o.idx] > 0.02)
    .sort((a, b) => b.z - a.z);
  for (const { t: [i, j, k2] } of order) drawTri(ctx, texture, size, size, [uv[i], uv[j], uv[k2]], [d[i], d[j], d[k2]], 0.6);
  // La parte alta de la frente es la menos fiable (suele estar tapada por el
  // pelo en tus fotos): se desvanece desde las cejas hacia arriba para dejar
  // ver la frente de la escena, con su luz.
  const brow: Vec2 = [(d[105][0] + d[334][0]) / 2, (d[105][1] + d[334][1]) / 2];
  const top = d[10];
  const a: Vec2 = [brow[0] + (top[0] - brow[0]) * 0.08, brow[1] + (top[1] - brow[1]) * 0.08];
  const g = ctx.createLinearGradient(a[0], a[1], top[0], top[1]);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, "rgba(0,0,0,0.95)");
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cw, ch);
  ctx.globalCompositeOperation = 'source-over';
  if (scene) {
    const eyeMask = polyMask(cw, ch, [EYE_R, EYE_L].map((poly) => poly.map((i) => d[i])), Math.max(0.5, cw * 0.002));
    colorize(ctx, cw, ch, scene, sceneKp, x0, y0, rw, rh, eyeMask, occlusion ?? null);
  }
  const ovalX = FACE_OVAL.map((i) => d[i][0]);
  return { canvas, x0, y0, k, faceWidth: Math.max(...ovalX) - Math.min(...ovalX) };
}

/**
 * Pone el color: la piel de la cara de la ESCENA (zona por zona: un lado más
 * cálido, mejillas sonrosadas…) se mide ignorando ojos, cejas, boca, barba y
 * pelo, y se aplica sobre la luminosidad del modelo. Labios e iris conservan
 * su diferencia de color respecto a la piel. Las luces y sombras de la escena
 * se aplican después, en la integración.
 */
function colorize(
  ctx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  scene: CanvasImageSource,
  kp: FaceKeypoints,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  keepColor: Float32Array,
  occlusion: PlacedMask | null,
) {
  // color de la piel de la escena en una rejilla pequeña alineada con el lienzo
  const q = Math.min(1, 160 / Math.max(rw, rh));
  const gw = Math.max(4, Math.round(rw * q));
  const gh = Math.max(4, Math.round(rh * q));
  const sc = createCanvas(gw, gh);
  const sctx = get2d(sc, true);
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(scene, x0, y0, rw, rh, 0, 0, gw, gh);
  const sp = sctx.getImageData(0, 0, gw, gh).data;
  const g = (i: number): Vec2 => [(kp.points[i][0] - x0) * q, (kp.points[i][1] - y0) * q];
  const area = polyMask(gw, gh, [LIPS, EYE_R, EYE_L, BROW_R, BROW_L].map((poly) => poly.map(g)), 0, FACE_OVAL.map(g));
  const n = gw * gh;
  // fuera lo que la segmentación marca como pelo o fondo
  if (occlusion) {
    const oc = createCanvas(gw, gh);
    const octx = get2d(oc, true);
    octx.drawImage(occlusion.canvas, (occlusion.x - x0) * q, (occlusion.y - y0) * q, occlusion.w * q, occlusion.h * q);
    const od = octx.getImageData(0, 0, gw, gh).data;
    for (let i = 0; i < n; i++) area[i] *= 1 - od[i * 4 + 3] / 255;
  }
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = 0.299 * sp[i * 4] + 0.587 * sp[i * 4 + 1] + 0.114 * sp[i * 4 + 2];
  const med = weightedMedian(L, area);
  if (!med || med < 12) return;
  const wt = new Float32Array(n);
  let maxW = 0;
  for (let i = 0; i < n; i++) wt[i] = area[i] * skinLike(L[i] / med);
  // solo lo que tiene color de piel (dos pasadas: la referencia se afina)
  for (let pass = 0; pass < 2; pass++) {
    const ref = chromaRef(sp, wt);
    if (!ref) break;
    for (let i = 0; i < n; i++) wt[i] = area[i] * skinLike(L[i] / med) * skinChroma(sp[i * 4], sp[i * 4 + 1], sp[i * 4 + 2], ref, pass ? 8 : 14);
  }
  for (let i = 0; i < n; i++) maxW = Math.max(maxW, wt[i]);
  if (maxW <= 0) return;
  const mean = [0, 0, 0, 0];
  let sw = 0;
  for (let i = 0; i < n; i++) {
    if (wt[i] <= 0) continue;
    for (let c = 0; c < 3; c++) mean[c] += sp[i * 4 + c] * wt[i];
    mean[3] += L[i] * wt[i];
    sw += wt[i];
  }
  for (let c = 0; c < 4; c++) mean[c] /= sw;
  const r = Math.max(2, Math.round(Math.max(gw, gh) * 0.07));
  const kappa = maxW * 0.02 + 1e-6;
  const chans = [0, 1, 2].map((c) => {
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = sp[i * 4 + c];
    return normalizedBlur(v, wt, gw, gh, r, mean[c], kappa);
  });
  const lumS = normalizedBlur(L, wt, gw, gh, r, mean[3], kappa);
  // razón de color (color / luminosidad) de la piel en cada zona
  const ratio = chans.map((cc) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = Math.max(0.4, Math.min(2.2, cc[i] / Math.max(4, lumS[i])));
    return gaussianishBlur(out, gw, gh, 2);
  });

  const img = ctx.getImageData(0, 0, cw, ch);
  const d = img.data;
  // nivel: la mediana de la piel del modelo pasa a la de la escena
  const Lm = new Float32Array(cw * ch);
  const am = new Float32Array(cw * ch);
  for (let i = 0; i < Lm.length; i++) {
    Lm[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    am[i] = d[i * 4 + 3] > 240 ? 1 : 0;
  }
  const medM = weightedMedian(Lm, am) ?? med;
  const level = Math.max(0.6, Math.min(1.6, mean[3] / Math.max(10, medM)));
  const fx = gw / cw;
  const fy = gh / ch;
  for (let y = 0; y < ch; y++) {
    const gy = Math.min(gh - 1, Math.max(0, (y + 0.5) * fy - 0.5));
    const yA = Math.floor(gy);
    const yB = Math.min(gh - 1, yA + 1);
    const ty = gy - yA;
    for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      const o = i * 4;
      if (d[o + 3] === 0) continue;
      const gx = Math.min(gw - 1, Math.max(0, (x + 0.5) * fx - 0.5));
      const xA = Math.floor(gx);
      const xB = Math.min(gw - 1, xA + 1);
      const tx = gx - xA;
      const lum = Lm[i];
      const nl = lum * level;
      // el vello oscuro no toma el color de la piel (ya trae el suyo)
      const dk = Math.max(darkness(lum / medM), keepColor[i] / 0.85);
      for (let c = 0; c < 3; c++) {
        const R = ratio[c];
        const r0 = (R[yA * gw + xA] * (1 - tx) + R[yA * gw + xB] * tx) * (1 - ty) + (R[yB * gw + xA] * (1 - tx) + R[yB * gw + xB] * tx) * ty;
        const rr = r0 + (1 - r0) * Math.min(1, dk * 0.85);
        // d - lum = diferencia de color propia (labios, ojos); 0 en la piel
        d[o + c] = nl * rr + (d[o + c] - lum) * level;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** Capa del rostro (como las de una foto) a partir del modelo reproyectado. */
export function modelLayer(r: ModelRender, featherFrac = 0.06): FaceLayer & { place: Transform } {
  const { canvas, k } = r;
  const w = canvas.width;
  const h = canvas.height;
  const data = get2d(canvas, true).getImageData(0, 0, w, h).data;
  let mask: Float32Array = new Float32Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] / 255;
  // difuminado hacia dentro, proporcional al tamaño de la cara
  const f = Math.max(1, r.faceWidth * featherFrac);
  mask = gaussianishBlur(mask, w, h, f / 2);
  for (let i = 0; i < mask.length; i++) {
    const t = Math.min(1, Math.max(0, (mask[i] - 0.5) * 2));
    mask[i] = t * t * (3 - 2 * t);
  }
  const lab = rgbaToLab(data, w * h);
  return {
    width: w,
    height: h,
    offsetX: 0,
    offsetY: 0,
    k: 1,
    sourceId: 'model',
    lab,
    mask,
    stats: labStats(lab, mask),
    place: { x: r.x0 + w / (2 * k), y: r.y0 + h / (2 * k), scale: 1 / k, rotation: 0, flipX: false },
  };
}
