// Codificación de la animación resultante: GIF (siempre disponible) o WebP
// animado (si el navegador sabe codificar WebP: Chrome/Android/Edge/Firefox).
import { GIFEncoder, applyPalette, quantize } from "gifenc";
import type { RGBImage } from "./imaging";

export async function encodeGif(frames: RGBImage[], delays: number[], onFrame?: (i: number) => void): Promise<Uint8Array> {
  const gif = GIFEncoder();
  for (let i = 0; i < frames.length; i++) {
    const { width, height, data } = frames[i];
    let transparent = false;
    for (let p = 3; p < data.length; p += 4)
      if (data[p] < 128) {
        transparent = true;
        break;
      }
    const format = transparent ? "rgba4444" : "rgb565";
    const palette = quantize(data, 256, transparent ? { format, oneBitAlpha: true } : { format });
    const index = applyPalette(data, palette, format);
    const tIndex = transparent ? palette.findIndex((c) => c[3] === 0) : -1;
    gif.writeFrame(index, width, height, {
      palette,
      delay: delays[i],
      repeat: 0,
      transparent: tIndex >= 0,
      transparentIndex: Math.max(0, tIndex),
    });
    onFrame?.(i);
    if (i % 4 === 3) await new Promise((r) => setTimeout(r));
  }
  gif.finish();
  return withGifComment(gif.bytes(), "AI-Generated: Mueca (imagen modificada con IA)");
}

/** Inserta una extensión de comentario GIF justo después de la tabla de color global. */
function withGifComment(gif: Uint8Array, text: string): Uint8Array {
  const flags = gif[10];
  const at = 13 + (flags & 0x80 ? 3 * (1 << ((flags & 7) + 1)) : 0);
  const t = new TextEncoder().encode(text).subarray(0, 255);
  const ext = new Uint8Array(t.length + 4);
  ext.set([0x21, 0xfe, t.length], 0);
  ext.set(t, 3); // termina con un bloque de tamaño 0
  const out = new Uint8Array(gif.length + ext.length);
  out.set(gif.subarray(0, at), 0);
  out.set(ext, at);
  out.set(gif.subarray(at), at + ext.length);
  return out;
}

let webpSupport: boolean | null = null;
export async function canEncodeWebp(): Promise<boolean> {
  if (webpSupport === null) {
    try {
      const c = new OffscreenCanvas(2, 2);
      c.getContext("2d")!.fillRect(0, 0, 1, 1); // convertToBlob exige un contexto
      const b = await c.convertToBlob({ type: "image/webp" });
      webpSupport = b.type === "image/webp";
    } catch {
      webpSupport = false;
    }
  }
  return webpSupport;
}

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
function chunk(id: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + (data.length & 1));
  out.set(ascii(id), 0);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}
const le24 = (d: Uint8Array, o: number, v: number) => d.set([v & 255, (v >> 8) & 255, (v >> 16) & 255], o);

/** WebP animado: cada fotograma se codifica con el navegador y se monta en un contenedor ANIM/ANMF. */
export async function encodeWebp(frames: RGBImage[], delays: number[], onFrame?: (i: number) => void): Promise<Uint8Array> {
  const { width: W, height: H } = frames[0];
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext("2d")!;
  const body: Uint8Array[] = [];
  let alpha = false;
  for (let i = 0; i < frames.length; i++) {
    ctx.putImageData(new ImageData(new Uint8ClampedArray(frames[i].data), W, H), 0, 0);
    const still = new Uint8Array(await (await canvas.convertToBlob({ type: "image/webp", quality: 0.9 })).arrayBuffer());
    // nos quedamos con ALPH + VP8/VP8L del fotograma suelto
    const dv = new DataView(still.buffer);
    const keep: Uint8Array[] = [];
    for (let o = 12; o + 8 <= still.length; ) {
      const id = String.fromCharCode(...still.subarray(o, o + 4));
      const size = dv.getUint32(o + 4, true);
      if (id === "ALPH" || id === "VP8 " || id === "VP8L") keep.push(still.subarray(o, o + 8 + size + (size & 1)));
      if (id === "ALPH") alpha = true;
      o += 8 + size + (size & 1);
    }
    const head = new Uint8Array(16);
    le24(head, 6, W - 1);
    le24(head, 9, H - 1);
    le24(head, 12, Math.min(0xffffff, Math.round(delays[i])));
    head[15] = 0b10; // sin mezcla con el fotograma anterior, sin borrado
    const len = keep.reduce((s, k) => s + k.length, 0);
    const data = new Uint8Array(16 + len);
    data.set(head, 0);
    let o = 16;
    for (const k of keep) {
      data.set(k, o);
      o += k.length;
    }
    body.push(chunk("ANMF", data));
    onFrame?.(i);
  }
  const x = new Uint8Array(10);
  x[0] = 0b10 | (alpha ? 0x10 : 0); // animación (+ alfa)
  le24(x, 4, W - 1);
  le24(x, 7, H - 1);
  const anim = new Uint8Array(6); // fondo transparente, repetir siempre
  const parts = [chunk("VP8X", x), chunk("ANIM", anim), ...body];
  const len = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(12 + len);
  out.set(ascii("RIFF"), 0);
  new DataView(out.buffer).setUint32(4, 4 + len, true);
  out.set(ascii("WEBP"), 8);
  let o = 12;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
