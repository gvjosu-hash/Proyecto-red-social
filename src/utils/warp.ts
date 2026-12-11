/**
 * Adaptación de la forma: deforma tu rostro para que encaje en la forma de la
 * cara de la escena, con una malla de triángulos (warp afín por partes).
 *
 *  1. Se toman ~150 puntos clave (contorno, cejas, ojos, nariz, boca, mejillas)
 *     en tu foto y en la cara de la escena.
 *  2. La forma de la escena se expresa en un "marco de la cara" normalizado por
 *     los ojos, y se lleva al marco de tus ojos: así la deformación solo cambia
 *     la FORMA (proporciones), no la posición, y sigue al rostro si lo mueves.
 *  3. Se triangula (Delaunay) y cada triángulo se dibuja con su transformación
 *     afín en el canvas (acelerado por GPU).
 */
import type { FaceKeypoints, Vec2, WarpSettings } from '../types';
import type { FaceLayer } from './imageProcessing';
import { get2d } from './imageProcessing';

// Puntos de MediaPipe Face Mesh usados para la malla
const OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];
const CHEEKS = [50, 280, 205, 425, 123, 352, 116, 345, 187, 411, 147, 376, 207, 427, 216, 436, 117, 346, 118, 347, 101, 330, 36, 266, 142, 371, 214, 434, 192, 416, 135, 364, 169, 394, 32, 262];
const FEATURES = [
  // ojos
  33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246,
  362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398,
  // cejas
  70, 63, 105, 66, 107, 55, 65, 52, 53, 46, 300, 293, 334, 296, 336, 285, 295, 282, 283, 276,
  // nariz
  1, 2, 98, 327, 4, 5, 195, 197, 6, 168, 48, 278, 64, 294, 129, 358, 94, 19,
  // labios (contorno exterior)
  61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185,
  // frente / sienes
  151, 9, 108, 337, 69, 299,
];
const CONTOUR_SET = new Set([...OVAL, ...CHEEKS]);
const MESH_IDS = [...new Set([...OVAL, ...CHEEKS, ...FEATURES])];

export interface WarpMesh {
  /** puntos en px del recorte (sin deformar) */
  src: Vec2[];
  /** puntos destino en px del lienzo de salida (incluye el margen `pad`) */
  dst: Vec2[];
  tris: [number, number, number][];
  pad: number;
  outW: number;
  outH: number;
  /** px del recorte -> coordenadas centradas del lienzo deformado */
  forward: (p: Vec2) => Vec2;
  /** coordenadas centradas del lienzo deformado -> px del recorte */
  inverse: (q: Vec2) => Vec2;
}

// ---------------------------------------------------------------------------
// Marco normalizado de la cara (origen entre los ojos, unidad = distancia entre ojos)
// ---------------------------------------------------------------------------

function frame(a: Vec2, b: Vec2) {
  const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const d = Math.max(1e-6, Math.hypot(ex, ey));
  const c = ex / d;
  const s = ey / d;
  return {
    to: (p: Vec2): Vec2 => {
      const dx = p[0] - mid[0];
      const dy = p[1] - mid[1];
      return [(c * dx + s * dy) / d, (-s * dx + c * dy) / d];
    },
    from: (n: Vec2): Vec2 => [mid[0] + d * (c * n[0] - s * n[1]), mid[1] + d * (s * n[0] + c * n[1])],
  };
}

/**
 * Tabla de simetría izquierda↔derecha de los puntos (para cuando tu foto se
 * voltea): para cada punto, el más cercano a su reflejo en una cara frontal.
 */
function mirrorTable(normPts: Vec2[], ids: number[]): Map<number, number> {
  const table = new Map<number, number>();
  for (const i of ids) {
    const r: Vec2 = [-normPts[i][0], normPts[i][1]];
    let best = i;
    let bd = Infinity;
    for (const j of ids) {
      const d = (normPts[j][0] - r[0]) ** 2 + (normPts[j][1] - r[1]) ** 2;
      if (d < bd) {
        bd = d;
        best = j;
      }
    }
    table.set(i, best);
  }
  return table;
}

// ---------------------------------------------------------------------------
// Delaunay (Bowyer–Watson). Con ~200 puntos es instantáneo.
// ---------------------------------------------------------------------------

export function delaunay(pts: Vec2[]): [number, number, number][] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  const dm = Math.max(maxX - minX, maxY - minY) * 20;
  const mx = (minX + maxX) / 2;
  const my = (minY + maxY) / 2;
  const all: Vec2[] = [...pts, [mx - dm, my - dm], [mx + dm, my - dm], [mx, my + dm]];
  const n = pts.length;
  type T = { a: number; b: number; c: number; cx: number; cy: number; r2: number };
  const circum = (a: number, b: number, c: number): T => {
    const [ax, ay] = all[a];
    const [bx, by] = all[b];
    const [cx, cy] = all[c];
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by)) || 1e-12;
    const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
    const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
    return { a, b, c, cx: ux, cy: uy, r2: (ax - ux) ** 2 + (ay - uy) ** 2 };
  };
  let tris: T[] = [circum(n, n + 1, n + 2)];
  for (let i = 0; i < n; i++) {
    const [px, py] = all[i];
    const bad: T[] = [];
    const keep: T[] = [];
    for (const t of tris) ((px - t.cx) ** 2 + (py - t.cy) ** 2 < t.r2 ? bad : keep).push(t);
    const edges = new Map<string, [number, number]>();
    for (const t of bad) {
      for (const [u, v] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]] as [number, number][]) {
        const key = u < v ? `${u},${v}` : `${v},${u}`;
        if (edges.has(key)) edges.delete(key);
        else edges.set(key, [u, v]);
      }
    }
    tris = keep;
    for (const [u, v] of edges.values()) tris.push(circum(u, v, i));
  }
  return tris.filter((t) => t.a < n && t.b < n && t.c < n).map((t) => [t.a, t.b, t.c]);
}

// ---------------------------------------------------------------------------
// Geometría de triángulos
// ---------------------------------------------------------------------------

function bary(p: Vec2, a: Vec2, b: Vec2, c: Vec2): [number, number, number] | null {
  const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (Math.abs(d) < 1e-9) return null;
  const l1 = ((b[1] - c[1]) * (p[0] - c[0]) + (c[0] - b[0]) * (p[1] - c[1])) / d;
  const l2 = ((c[1] - a[1]) * (p[0] - c[0]) + (a[0] - c[0]) * (p[1] - c[1])) / d;
  const l3 = 1 - l1 - l2;
  const e = -1e-4;
  return l1 >= e && l2 >= e && l3 >= e ? [l1, l2, l3] : null;
}

function mapThrough(p: Vec2, from: Vec2[], to: Vec2[], tris: [number, number, number][]): Vec2 | null {
  for (const [i, j, k] of tris) {
    const w = bary(p, from[i], from[j], from[k]);
    if (w) return [w[0] * to[i][0] + w[1] * to[j][0] + w[2] * to[k][0], w[0] * to[i][1] + w[1] * to[j][1] + w[2] * to[k][1]];
  }
  return null;
}

/** Afín que lleva el triángulo (s0,s1,s2) a (d0,d1,d2): [a, b, c, d, e, f] para setTransform. */
export function affine(s0: Vec2, s1: Vec2, s2: Vec2, d0: Vec2, d1: Vec2, d2: Vec2): [number, number, number, number, number, number] | null {
  const den = s0[0] * (s1[1] - s2[1]) + s1[0] * (s2[1] - s0[1]) + s2[0] * (s0[1] - s1[1]);
  if (Math.abs(den) < 1e-9) return null;
  const a = (d0[0] * (s1[1] - s2[1]) + d1[0] * (s2[1] - s0[1]) + d2[0] * (s0[1] - s1[1])) / den;
  const c = (d0[0] * (s2[0] - s1[0]) + d1[0] * (s0[0] - s2[0]) + d2[0] * (s1[0] - s0[0])) / den;
  const e = (d0[0] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[0] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[0] * (s0[0] * s1[1] - s1[0] * s0[1])) / den;
  const b = (d0[1] * (s1[1] - s2[1]) + d1[1] * (s2[1] - s0[1]) + d2[1] * (s0[1] - s1[1])) / den;
  const d = (d0[1] * (s2[0] - s1[0]) + d1[1] * (s0[0] - s2[0]) + d2[1] * (s1[0] - s0[0])) / den;
  const f = (d0[1] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[1] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[1] * (s0[0] * s1[1] - s1[0] * s0[1])) / den;
  return [a, b, c, d, e, f];
}

// ---------------------------------------------------------------------------
// Construcción de la malla
// ---------------------------------------------------------------------------

/**
 * @param mirror  si tu rostro se dibuja volteado (Espejo), para emparejar
 *                tu lado izquierdo con el derecho de la escena.
 */
export function computeWarpMesh(
  layer: FaceLayer,
  srcKp: FaceKeypoints,
  sceneKp: FaceKeypoints,
  settings: WarpSettings,
  mirror: boolean,
): WarpMesh | null {
  if (srcKp.points.length < 468 || sceneKp.points.length < 468) return null;
  const wc = settings.contour / 100;
  const wf = settings.features / 100;
  if (wc <= 0 && wf <= 0) return null;

  const toCrop = (p: Vec2): Vec2 => [(p[0] - layer.offsetX) * layer.k, (p[1] - layer.offsetY) * layer.k];
  const srcAll = srcKp.points.map(toCrop);
  const srcFrame = frame(toCrop(srcKp.leftEye), toCrop(srcKp.rightEye));
  const sceneFrame = frame(sceneKp.leftEye, sceneKp.rightEye);
  const sceneNorm = sceneKp.points.map(sceneFrame.to);

  let partner = (i: number) => i;
  if (mirror) {
    // tabla de simetría calculada sobre la cara más frontal de las dos
    const srcNorm = srcKp.points.map(frame(srcKp.leftEye, srcKp.rightEye).to);
    const yaw = (n: Vec2[]) => Math.abs(n[1][0]);
    const table = mirrorTable(yaw(srcNorm) < yaw(sceneNorm) ? srcNorm : sceneNorm, MESH_IDS);
    partner = (i) => table.get(i) ?? i;
  }

  const src: Vec2[] = [];
  const dstRaw: Vec2[] = [];
  for (const i of MESH_IDS) {
    const p = srcAll[i];
    const n = sceneNorm[partner(i)];
    const target = srcFrame.from(mirror ? [-n[0], n[1]] : n);
    const w = CONTOUR_SET.has(i) ? wc : wf;
    src.push(p);
    dstRaw.push([p[0] + (target[0] - p[0]) * w, p[1] + (target[1] - p[1]) * w]);
  }

  // Margen para que el contorno pueda crecer más allá del recorte
  let over = 0;
  for (const [x, y] of dstRaw) over = Math.max(over, -x, -y, x - layer.width, y - layer.height);
  const pad = Math.ceil(Math.max(0, over) + 8);
  const W = layer.width;
  const H = layer.height;

  // Anclas fijas en un marco exterior: la zona fuera de la cara no se deforma
  const R = pad + Math.max(W, H) * 0.15;
  const anchors: Vec2[] = [];
  const steps = 4;
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    anchors.push([-R + (W + 2 * R) * t, -R], [W + R, -R + (H + 2 * R) * t], [W + R - (W + 2 * R) * t, H + R], [-R, H + R - (H + 2 * R) * t]);
  }
  for (const a of anchors) {
    src.push(a);
    dstRaw.push(a);
  }

  const tris = delaunay(src);
  const dst = dstRaw.map(([x, y]) => [x + pad, y + pad] as Vec2);
  const outW = W + 2 * pad;
  const outH = H + 2 * pad;
  return {
    src,
    dst,
    tris,
    pad,
    outW,
    outH,
    forward: (p) => {
      const q = mapThrough(p, src, dst, tris) ?? [p[0] + pad, p[1] + pad];
      return [q[0] - outW / 2, q[1] - outH / 2];
    },
    inverse: (qc) => {
      const q: Vec2 = [qc[0] + outW / 2, qc[1] + outH / 2];
      return mapThrough(q, dst, src, tris) ?? [q[0] - pad, q[1] - pad];
    },
  };
}

/** Dibuja `source` (tamaño del recorte) deformado según la malla en `out`. */
export function renderWarp(source: HTMLCanvasElement, mesh: WarpMesh, out: HTMLCanvasElement): void {
  if (out.width !== mesh.outW || out.height !== mesh.outH) {
    out.width = mesh.outW;
    out.height = mesh.outH;
  }
  const ctx = get2d(out);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, out.width, out.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const { src, dst, tris } = mesh;
  for (const [i, j, k] of tris) {
    const s0 = src[i], s1 = src[j], s2 = src[k];
    // los triángulos totalmente fuera del recorte no tienen nada que dibujar
    const bx0 = Math.max(0, Math.floor(Math.min(s0[0], s1[0], s2[0])) - 1);
    const by0 = Math.max(0, Math.floor(Math.min(s0[1], s1[1], s2[1])) - 1);
    const bx1 = Math.min(source.width, Math.ceil(Math.max(s0[0], s1[0], s2[0])) + 1);
    const by1 = Math.min(source.height, Math.ceil(Math.max(s0[1], s1[1], s2[1])) + 1);
    if (bx1 <= bx0 || by1 <= by0) continue;
    const m = affine(s0, s1, s2, dst[i], dst[j], dst[k]);
    if (!m) continue;
    // Recorte con el triángulo destino un poco ampliado (evita costuras finas)
    const d0 = dst[i], d1 = dst[j], d2 = dst[k];
    const cx = (d0[0] + d1[0] + d2[0]) / 3;
    const cy = (d0[1] + d1[1] + d2[1]) / 3;
    const grow = (p: Vec2): Vec2 => {
      const dx = p[0] - cx;
      const dy = p[1] - cy;
      const l = Math.hypot(dx, dy) || 1;
      return [p[0] + (dx / l) * 0.7, p[1] + (dy / l) * 0.7];
    };
    const g0 = grow(d0), g1 = grow(d1), g2 = grow(d2);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(g0[0], g0[1]);
    ctx.lineTo(g1[0], g1[1]);
    ctx.lineTo(g2[0], g2[1]);
    ctx.closePath();
    ctx.clip();
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    ctx.drawImage(source, bx0, by0, bx1 - bx0, by1 - by0, bx0, by0, bx1 - bx0, by1 - by0);
    ctx.restore();
  }
}
