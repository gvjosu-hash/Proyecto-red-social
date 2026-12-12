// Operaciones de imagen en JS puro (sin OpenCV): alineación, recorte afín,
// máscara de cara, igualación de color y pegado de vuelta.
// Puerto directo de backend/app/pipeline/{swapper,blending}.py.

export type Pt = [number, number];
/** Matriz afín 2x3 [a, b, tx, c, d, ty]: x' = a·x + b·y + tx ; y' = c·x + d·y + ty */
export type Affine = [number, number, number, number, number, number];

export interface RGBImage {
  width: number;
  height: number;
  data: Uint8ClampedArray; // RGBA
}

const ARCFACE_112: Pt[] = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

/** Plantilla ArcFace para un recorte de `size` px (la de 128 = la de 112 desplazada 8 px). */
export function arcfaceTemplate(size: number): Pt[] {
  if (size % 112 === 0) return ARCFACE_112.map(([x, y]) => [x * (size / 112), y * (size / 112)]);
  const r = size / 128;
  return ARCFACE_112.map(([x, y]) => [x * r + 8 * r, y * r]);
}

/** Semejanza (rotación + escala uniforme + traslación) por mínimos cuadrados: src -> dst. */
export function similarity(src: Pt[], dst: Pt[]): Affine {
  const n = src.length;
  let sx = 0, sy = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    sx += src[i][0]; sy += src[i][1]; dx += dst[i][0]; dy += dst[i][1];
  }
  sx /= n; sy /= n; dx /= n; dy /= n;
  let num1 = 0, num2 = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i][0] - sx, py = src[i][1] - sy;
    const qx = dst[i][0] - dx, qy = dst[i][1] - dy;
    num1 += px * qx + py * qy;
    num2 += px * qy - py * qx;
    den += px * px + py * py;
  }
  const a = num1 / den, b = num2 / den;
  return [a, -b, dx - (a * sx - b * sy), b, a, dy - (b * sx + a * sy)];
}

export function invert(m: Affine): Affine {
  const [a, b, tx, c, d, ty] = m;
  const det = a * d - b * c;
  const ia = d / det, ib = -b / det, ic = -c / det, id = a / det;
  return [ia, ib, -(ia * tx + ib * ty), ic, id, -(ic * tx + id * ty)];
}

/** Recorte alineado size×size en RGB float [0,1] (HWC). Fuera de la imagen = negro. */
export function warpCrop(img: RGBImage, m: Affine, size: number): Float32Array {
  const inv = invert(m);
  const out = new Float32Array(size * size * 3);
  const { width: w, height: h, data } = img;
  for (let v = 0; v < size; v++) {
    for (let u = 0; u < size; u++) {
      const x = inv[0] * u + inv[1] * v + inv[2];
      const y = inv[3] * u + inv[4] * v + inv[5];
      const o = (v * size + u) * 3;
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const fx = x - x0, fy = y - y0;
      for (let c = 0; c < 3; c++) {
        let acc = 0;
        for (let j = 0; j < 2; j++) {
          const yy = y0 + j;
          if (yy < 0 || yy >= h) continue;
          const wy = j ? fy : 1 - fy;
          for (let i = 0; i < 2; i++) {
            const xx = x0 + i;
            if (xx < 0 || xx >= w) continue;
            acc += data[(yy * w + xx) * 4 + c] * wy * (i ? fx : 1 - fx);
          }
        }
        out[o + c] = acc / 255;
      }
    }
  }
  return out;
}

/** HWC -> NCHW */
export function toCHW(hwc: Float32Array, size: number, mean = 0, std = 1): Float32Array {
  const plane = size * size;
  const out = new Float32Array(plane * 3);
  for (let p = 0; p < plane; p++) {
    out[p] = (hwc[p * 3] - mean) / std;
    out[p + plane] = (hwc[p * 3 + 1] - mean) / std;
    out[p + 2 * plane] = (hwc[p * 3 + 2] - mean) / std;
  }
  return out;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);

/** Máscara de cara: elipse × rampa de frente × borde suave (igual que el backend). */
export function faceMask(size: number, blur = 0.3, paddingTop = 0): Float32Array {
  const m = new Float32Array(size * size);
  const cy = 0.56 + paddingTop * 0.5, ry = 0.5 - paddingTop * 0.5;
  const feather = Math.max(0.05, blur * 0.6);
  const top = 0.12 + paddingTop;
  const blurAmount = size * 0.5 * blur * 0.5;
  const area = Math.max(blurAmount / 2, 1);
  for (let y = 0; y < size; y++) {
    const yy = y / size;
    const ramp = smooth(clamp01((yy - top) / 0.14));
    for (let x = 0; x < size; x++) {
      const xx = x / size;
      const d = ((xx - 0.5) / 0.43) ** 2 + ((yy - cy) / ry) ** 2;
      const ell = smooth(clamp01((1 - d) / feather));
      const edge = Math.min(x, y, size - 1 - x, size - 1 - y);
      const box = smooth(clamp01((edge - area * 0.5) / Math.max(area, 1)));
      m[y * size + x] = ell * ramp * box;
    }
  }
  return m;
}

// --- sRGB <-> Lab (D65) ---
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const fLab = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
const fInv = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);

function rgbToLab(r: number, g: number, b: number, out: Float32Array, o: number) {
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const fx = fLab(X), fy = fLab(Y), fz = fLab(Z);
  out[o] = 116 * fy - 16;
  out[o + 1] = 500 * (fx - fy);
  out[o + 2] = 200 * (fy - fz);
}

function labToRgb(L: number, A: number, Bv: number, out: Float32Array, o: number) {
  const fy = (L + 16) / 116, fx = fy + A / 500, fz = fy - Bv / 200;
  const X = fInv(fx) * 0.95047, Y = fInv(fy), Z = fInv(fz) * 1.08883;
  const R = 3.2406 * X - 1.5372 * Y - 0.4986 * Z;
  const G = -0.9689 * X + 1.8758 * Y + 0.0415 * Z;
  const B = 0.0557 * X - 0.204 * Y + 1.057 * Z;
  out[o] = clamp01(gam(Math.max(0, R)));
  out[o + 1] = clamp01(gam(Math.max(0, G)));
  out[o + 2] = clamp01(gam(Math.max(0, B)));
}

/** Igualación de color media/desviación en Lab de `src` hacia `ref` dentro de la máscara. */
export function matchColor(src: Float32Array, ref: Float32Array, mask: Float32Array, strength: number): Float32Array {
  if (strength <= 0) return src;
  const n = mask.length;
  const a = new Float32Array(n * 3), b = new Float32Array(n * 3);
  for (let p = 0; p < n; p++) {
    rgbToLab(src[p * 3], src[p * 3 + 1], src[p * 3 + 2], a, p * 3);
    rgbToLab(ref[p * 3], ref[p * 3 + 1], ref[p * 3 + 2], b, p * 3);
  }
  const stats = (x: Float32Array, c: number) => {
    let s = 0, m = 0, v = 0;
    for (let p = 0; p < n; p++) if (mask[p] > 0.5) { s++; m += x[p * 3 + c]; }
    if (s < 50) return null;
    m /= s;
    for (let p = 0; p < n; p++) if (mask[p] > 0.5) v += (x[p * 3 + c] - m) ** 2;
    return [m, Math.sqrt(v / s)] as const;
  };
  const params: [number, number, number][] = [];
  for (let c = 0; c < 3; c++) {
    const sa = stats(a, c), sb = stats(b, c);
    if (!sa || !sb) return src;
    const scale = c === 0 ? Math.min(1.4, Math.max(0.7, sb[1] / (sa[1] + 1e-6))) : 1;
    params.push([sa[0], scale, sb[0]]);
  }
  const out = new Float32Array(n * 3);
  const lab = new Float32Array(3);
  for (let p = 0; p < n; p++) {
    for (let c = 0; c < 3; c++) {
      const v = a[p * 3 + c];
      const [ma, sc, mb] = params[c];
      lab[c] = v + ((v - ma) * sc + mb - v) * strength;
    }
    labToRgb(lab[0], lab[1], lab[2], out, p * 3);
  }
  return out;
}

/** Pega el recorte `crop` (RGB [0,1] HWC, size×size) en `img` (in situ) deshaciendo `m`. */
export function pasteBack(img: RGBImage, crop: Float32Array, m: Affine, mask: Float32Array, size: number) {
  const inv = invert(m);
  const corners: Pt[] = [[0, 0], [size, 0], [size, size], [0, size]];
  const xs = corners.map(([u, v]) => inv[0] * u + inv[1] * v + inv[2]);
  const ys = corners.map(([u, v]) => inv[3] * u + inv[4] * v + inv[5]);
  const { width: w, height: h, data } = img;
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 2), x1 = Math.min(w, Math.ceil(Math.max(...xs)) + 2);
  const y0 = Math.max(0, Math.floor(Math.min(...ys)) - 2), y1 = Math.min(h, Math.ceil(Math.max(...ys)) + 2);
  const sample = (arr: Float32Array, ch: number, stride: number, u: number, v: number, clampEdge: boolean) => {
    if (clampEdge) {
      u = Math.min(size - 1, Math.max(0, u));
      v = Math.min(size - 1, Math.max(0, v));
    }
    const u0 = Math.floor(u), v0 = Math.floor(v);
    const fu = u - u0, fv = v - v0;
    let acc = 0;
    for (let j = 0; j < 2; j++) {
      const vv = Math.min(size - 1, v0 + j);
      if (vv < 0 || v0 + j >= size) continue;
      for (let i = 0; i < 2; i++) {
        const uu = Math.min(size - 1, u0 + i);
        if (uu < 0 || u0 + i >= size) continue;
        acc += arr[(vv * size + uu) * stride + ch] * (j ? fv : 1 - fv) * (i ? fu : 1 - fu);
      }
    }
    return acc;
  };
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const u = m[0] * x + m[1] * y + m[2];
      const v = m[3] * x + m[4] * y + m[5];
      if (u < -1 || v < -1 || u > size || v > size) continue;
      const a = clamp01(sample(mask, 0, 1, u, v, false));
      if (a <= 0.001) continue;
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const f = sample(crop, c, 3, u, v, true) * 255;
        data[o + c] = Math.round(f * a + data[o + c] * (1 - a));
      }
    }
  }
}

/** Luminosidad L* (0–100) de un recorte RGB [0,1] HWC. */
export function lightness(rgb: Float32Array): Float32Array {
  const n = rgb.length / 3, out = new Float32Array(n), lab = new Float32Array(3);
  for (let p = 0; p < n; p++) {
    rgbToLab(rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2], lab, 0);
    out[p] = lab[0];
  }
  return out;
}

/** Dilatación (máximo) separable de radio r sobre una máscara cuadrada. */
export function dilate(src: Float32Array, size: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let m = 0;
      for (let i = Math.max(0, x - r); i <= Math.min(size - 1, x + r); i++) m = Math.max(m, src[y * size + i]);
      tmp[y * size + x] = m;
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let m = 0;
      for (let i = Math.max(0, y - r); i <= Math.min(size - 1, y + r); i++) m = Math.max(m, tmp[i * size + x]);
      out[y * size + x] = m;
    }
  return out;
}

export function l2normalize(v: Float32Array): Float32Array {
  let s = 0;
  for (const x of v) s += x * x;
  const n = Math.sqrt(s) || 1;
  return v.map((x) => x / n);
}

/** Desenfoque gaussiano separable de una máscara cuadrada size×size. */
export function gaussianBlur(src: Float32Array, size: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  const at = (i: number) => (i < 0 ? -i : i >= size ? 2 * size - 2 - i : i); // borde reflejado
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += src[y * size + at(x + i)] * k[i + r];
      tmp[y * size + x] = a;
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += tmp[at(y + i) * size + x] * k[i + r];
      out[y * size + x] = a;
    }
  return out;
}

/** Remuestrea una máscara cuadrada (bilineal, alineada por centros de píxel). */
export function resizeMask(src: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return src;
  const out = new Float32Array(to * to);
  const s = from / to;
  for (let y = 0; y < to; y++) {
    const fy = Math.min(from - 1, Math.max(0, (y + 0.5) * s - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(from - 1, y0 + 1), wy = fy - y0;
    for (let x = 0; x < to; x++) {
      const fx = Math.min(from - 1, Math.max(0, (x + 0.5) * s - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(from - 1, x0 + 1), wx = fx - x0;
      out[y * to + x] =
        (src[y0 * from + x0] * (1 - wx) + src[y0 * from + x1] * wx) * (1 - wy) +
        (src[y1 * from + x0] * (1 - wx) + src[y1 * from + x1] * wx) * wy;
    }
  }
  return out;
}
