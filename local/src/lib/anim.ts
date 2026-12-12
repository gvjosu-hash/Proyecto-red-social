// Decodificación de GIF y WebP animados a fotogramas completos (ya compuestos).
// 1º ImageDecoder (WebCodecs: Chrome/Android/Edge); si no existe o falla,
// decodificadores propios: GIF con omggif y WebP desmontando el contenedor
// RIFF y decodificando cada fotograma con createImageBitmap (Safari incluido).
import { GifReader } from "omggif";
import type { Img } from "./protocol";

export interface Animation {
  width: number;
  height: number;
  frames: Img[];
  delays: number[]; // ms por fotograma
  /** fotogramas del archivo original (antes de reducir) */
  sourceFrames: number;
}

export const MAX_FRAMES = 120;
export const MAX_ANIM_SIDE = 480;

export async function isAnimatedFile(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
  if (isGif(head)) {
    try {
      return new GifReader(new Uint8Array(await file.arrayBuffer())).numFrames() > 1;
    } catch {
      return false;
    }
  }
  if (isWebp(head)) return riffChunks(head).some((c) => c.id === "ANIM" || c.id === "ANMF");
  return false;
}

const isGif = (b: Uint8Array) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46;
const isWebp = (b: Uint8Array) => str(b, 0, 4) === "RIFF" && str(b, 8, 4) === "WEBP";
const str = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

/** Fotogramas a usar: como mucho MAX_FRAMES, repartidos uniformemente (el tiempo total se mantiene). */
function pickFrames(n: number): number[] {
  if (n <= MAX_FRAMES) return [...Array(n).keys()];
  return [...Array(MAX_FRAMES).keys()].map((i) => Math.floor((i * n) / MAX_FRAMES));
}

class Scaler {
  readonly w: number;
  readonly h: number;
  private canvas = document.createElement("canvas");
  private ctx: CanvasRenderingContext2D;
  constructor(srcW: number, srcH: number) {
    const s = Math.min(1, MAX_ANIM_SIDE / Math.max(srcW, srcH));
    this.w = Math.max(1, Math.round(srcW * s));
    this.h = Math.max(1, Math.round(srcH * s));
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true })!;
    this.ctx.imageSmoothingQuality = "high";
  }
  frame(src: CanvasImageSource): Img {
    this.ctx.clearRect(0, 0, this.w, this.h);
    this.ctx.drawImage(src, 0, 0, this.w, this.h);
    const d = this.ctx.getImageData(0, 0, this.w, this.h);
    return { width: this.w, height: this.h, data: d.data };
  }
}

/** Agrupa duraciones al reducir fotogramas: cada fotograma elegido dura hasta el siguiente elegido. */
function mergeDelays(all: number[], picked: number[]): number[] {
  return picked.map((idx, i) => {
    const end = i + 1 < picked.length ? picked[i + 1] : all.length;
    let d = 0;
    for (let k = idx; k < end; k++) d += all[k];
    return d;
  });
}
// Igual que los navegadores: duraciones de 0–10 ms se muestran a 100 ms.
const fixDelay = (ms: number) => (ms <= 10 ? 100 : ms);

export async function decodeAnimation(file: File, onProgress?: (v: number) => void): Promise<Animation> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = isGif(bytes) ? "image/gif" : "image/webp";
  if ("ImageDecoder" in window) {
    try {
      return await withImageDecoder(bytes, type, onProgress);
    } catch (e) {
      console.warn("ImageDecoder falló; se usa el decodificador propio", e);
    }
  }
  return type === "image/gif" ? decodeGif(bytes, onProgress) : decodeWebp(bytes, onProgress);
}

async function withImageDecoder(bytes: Uint8Array, type: string, onProgress?: (v: number) => void): Promise<Animation> {
  if (!(await ImageDecoder.isTypeSupported(type))) throw new Error("tipo no soportado");
  const dec = new ImageDecoder({ data: bytes, type });
  await dec.tracks.ready;
  await dec.completed;
  const n = dec.tracks.selectedTrack!.frameCount;
  const durations: number[] = [];
  const picked = pickFrames(n);
  const want = new Set(picked);
  let scaler: Scaler | null = null;
  const frames: Img[] = [];
  for (let i = 0; i < n; i++) {
    const { image } = await dec.decode({ frameIndex: i });
    durations.push(fixDelay((image.duration ?? 100_000) / 1000));
    if (want.has(i)) {
      scaler ??= new Scaler(image.displayWidth, image.displayHeight);
      frames.push(scaler.frame(image));
    }
    image.close();
    onProgress?.((i + 1) / n);
  }
  dec.close();
  return { width: scaler!.w, height: scaler!.h, frames, delays: mergeDelays(durations, picked), sourceFrames: n };
}

// ------------------------------------------------------------------ GIF
async function decodeGif(bytes: Uint8Array, onProgress?: (v: number) => void): Promise<Animation> {
  const gif = new GifReader(bytes);
  const W = gif.width, H = gif.height, n = gif.numFrames();
  const canvas = new Uint8ClampedArray(W * H * 4);
  const picked = pickFrames(n);
  const want = new Set(picked);
  const scaler = new Scaler(W, H);
  const full = document.createElement("canvas");
  full.width = W;
  full.height = H;
  const fctx = full.getContext("2d")!;
  const frames: Img[] = [];
  const durations: number[] = [];
  for (let i = 0; i < n; i++) {
    const info = gif.frameInfo(i);
    const saved = info.disposal === 3 ? canvas.slice() : null;
    gif.decodeAndBlitFrameRGBA(i, canvas as unknown as Uint8Array); // solo pinta los píxeles no transparentes
    durations.push(fixDelay(info.delay * 10));
    if (want.has(i)) {
      fctx.putImageData(new ImageData(canvas.slice(), W, H), 0, 0);
      frames.push(scaler.frame(full));
    }
    if (info.disposal === 2) {
      for (let y = info.y; y < Math.min(H, info.y + info.height); y++)
        canvas.fill(0, (y * W + info.x) * 4, (y * W + Math.min(W, info.x + info.width)) * 4);
    } else if (saved) canvas.set(saved);
    onProgress?.((i + 1) / n);
    if (i % 10 === 9) await new Promise((r) => setTimeout(r));
  }
  return { width: scaler.w, height: scaler.h, frames, delays: mergeDelays(durations, picked), sourceFrames: n };
}

// ------------------------------------------------------------------ WebP
interface Chunk {
  id: string;
  start: number; // inicio de los datos
  size: number;
}

function riffChunks(b: Uint8Array, from = 12, to = b.length): Chunk[] {
  const out: Chunk[] = [];
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = from;
  while (o + 8 <= to) {
    const size = dv.getUint32(o + 4, true);
    out.push({ id: str(b, o, 4), start: o + 8, size });
    o += 8 + size + (size & 1);
  }
  return out;
}
const u24 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);

function riff(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(12 + len);
  const dv = new DataView(out.buffer);
  out.set([0x52, 0x49, 0x46, 0x46], 0);
  dv.setUint32(4, 4 + len, true);
  out.set([0x57, 0x45, 0x42, 0x50], 8);
  let o = 12;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function chunkBytes(id: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + (data.length & 1));
  for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

/** VP8X mínimo para un fotograma suelto con canal alfa. */
function vp8x(w: number, h: number, alpha: boolean): Uint8Array {
  const d = new Uint8Array(10);
  d[0] = alpha ? 0x10 : 0;
  d.set([(w - 1) & 255, ((w - 1) >> 8) & 255, ((w - 1) >> 16) & 255], 4);
  d.set([(h - 1) & 255, ((h - 1) >> 8) & 255, ((h - 1) >> 16) & 255], 7);
  return chunkBytes("VP8X", d);
}

async function decodeWebp(bytes: Uint8Array, onProgress?: (v: number) => void): Promise<Animation> {
  const top = riffChunks(bytes);
  const x = top.find((c) => c.id === "VP8X");
  if (!x) throw new Error("WebP sin animación");
  const W = u24(bytes, x.start + 4) + 1, H = u24(bytes, x.start + 7) + 1;
  const anmf = top.filter((c) => c.id === "ANMF");
  const n = anmf.length;
  const picked = pickFrames(n);
  const want = new Set(picked);
  const scaler = new Scaler(W, H);
  const full = document.createElement("canvas");
  full.width = W;
  full.height = H;
  const ctx = full.getContext("2d")!;
  const frames: Img[] = [];
  const durations: number[] = [];
  let prev: { x: number; y: number; w: number; h: number; dispose: boolean } | null = null;
  for (let i = 0; i < n; i++) {
    const f = anmf[i];
    const fx = u24(bytes, f.start) * 2, fy = u24(bytes, f.start + 3) * 2;
    const fw = u24(bytes, f.start + 6) + 1, fh = u24(bytes, f.start + 9) + 1;
    const dur = u24(bytes, f.start + 12);
    const flags = bytes[f.start + 15];
    const noBlend = (flags & 2) !== 0, dispose = (flags & 1) !== 0;
    durations.push(fixDelay(dur));
    if (prev?.dispose) ctx.clearRect(prev.x, prev.y, prev.w, prev.h);
    const sub = riffChunks(bytes, f.start + 16, f.start + f.size);
    const parts = sub.filter((c) => c.id === "ALPH" || c.id === "VP8 " || c.id === "VP8L");
    const hasAlpha = parts.some((c) => c.id === "ALPH");
    const still = riff([
      ...(hasAlpha ? [vp8x(fw, fh, true)] : []),
      ...parts.map((c) => chunkBytes(c.id, bytes.subarray(c.start, c.start + c.size))),
    ]);
    const bmp = await createImageBitmap(new Blob([still], { type: "image/webp" }));
    if (noBlend) ctx.clearRect(fx, fy, fw, fh);
    ctx.drawImage(bmp, fx, fy);
    bmp.close();
    if (want.has(i)) frames.push(scaler.frame(full));
    prev = { x: fx, y: fy, w: fw, h: fh, dispose };
    onProgress?.((i + 1) / n);
  }
  return { width: scaler.w, height: scaler.h, frames, delays: mergeDelays(durations, picked), sourceFrames: n };
}
