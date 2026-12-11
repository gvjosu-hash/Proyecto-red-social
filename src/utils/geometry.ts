import type { MaskShape, Transform, Vec2 } from '../types';

export const DEG = Math.PI / 180;

/**
 * Punto en coordenadas locales de la capa (origen en el centro del recorte)
 * -> coordenadas del fondo.  q = T + R(θ) · S · F · p
 */
export function layerToBg(t: Transform, p: Vec2): Vec2 {
  const fx = t.flipX ? -p[0] : p[0];
  const sx = fx * t.scale;
  const sy = p[1] * t.scale;
  const c = Math.cos(t.rotation * DEG);
  const s = Math.sin(t.rotation * DEG);
  return [t.x + c * sx - s * sy, t.y + s * sx + c * sy];
}

/** Inversa de layerToBg. */
export function bgToLayer(t: Transform, q: Vec2): Vec2 {
  const dx = q[0] - t.x;
  const dy = q[1] - t.y;
  const c = Math.cos(-t.rotation * DEG);
  const s = Math.sin(-t.rotation * DEG);
  const rx = (c * dx - s * dy) / t.scale;
  const ry = (s * dx + c * dy) / t.scale;
  return [t.flipX ? -rx : rx, ry];
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** Caja envolvente de la forma de máscara en coordenadas de la imagen origen. */
export function shapeBounds(shape: MaskShape): { x0: number; y0: number; x1: number; y1: number } {
  if (shape.kind === 'ellipse') {
    const th = shape.rotation * DEG;
    const c = Math.cos(th);
    const s = Math.sin(th);
    const hw = Math.sqrt(shape.rx * shape.rx * c * c + shape.ry * shape.ry * s * s);
    const hh = Math.sqrt(shape.rx * shape.rx * s * s + shape.ry * shape.ry * c * c);
    return { x0: shape.cx - hw, y0: shape.cy - hh, x1: shape.cx + hw, y1: shape.cy + hh };
  }
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of shape.points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1 };
}

/** Traza la forma en un contexto 2D, desplazada por (-ox, -oy). */
export function traceShape(ctx: CanvasRenderingContext2D, shape: MaskShape, ox: number, oy: number): void {
  ctx.beginPath();
  if (shape.kind === 'ellipse') {
    ctx.ellipse(shape.cx - ox, shape.cy - oy, Math.max(1, shape.rx), Math.max(1, shape.ry), shape.rotation * DEG, 0, Math.PI * 2);
  } else {
    shape.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x - ox, y - oy) : ctx.lineTo(x - ox, y - oy)));
    ctx.closePath();
  }
}

/** Escala un polígono respecto a su centroide (margen de la máscara automática). */
export function scalePolygon(points: Vec2[], factor: number): Vec2[] {
  const cx = points.reduce((s, p) => s + p[0], 0) / points.length;
  const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
  return points.map(([x, y]) => [cx + (x - cx) * factor, cy + (y - cy) * factor]);
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Transformación de semejanza (escala + rotación + traslación, con espejo
 * opcional) que lleva dos puntos de la capa (a1, a2; coordenadas centradas)
 * a dos puntos del fondo (b1, b2). Se usa para alinear por los ojos.
 */
export function alignTwoPoints(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2, flipX: boolean): Transform {
  const f = (p: Vec2): Vec2 => (flipX ? [-p[0], p[1]] : p);
  const fa1 = f(a1);
  const fa2 = f(a2);
  const u: Vec2 = [fa2[0] - fa1[0], fa2[1] - fa1[1]];
  const v: Vec2 = [b2[0] - b1[0], b2[1] - b1[1]];
  const scale = Math.hypot(v[0], v[1]) / Math.max(1e-6, Math.hypot(u[0], u[1]));
  const rotation = (Math.atan2(v[1], v[0]) - Math.atan2(u[1], u[0])) / DEG;
  const base: Transform = { x: 0, y: 0, scale, rotation: ((((rotation + 180) % 360) + 360) % 360) - 180, flipX };
  const midA: Vec2 = [(a1[0] + a2[0]) / 2, (a1[1] + a2[1]) / 2];
  const midB: Vec2 = [(b1[0] + b2[0]) / 2, (b1[1] + b2[1]) / 2];
  const off = layerToBg(base, midA);
  return { ...base, x: midB[0] - off[0], y: midB[1] - off[1] };
}

export function pointInPolygon(pts: Vec2[], p: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
