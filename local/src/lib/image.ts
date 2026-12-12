// Utilidades de imagen del lado de la interfaz.
import type { Img } from "./protocol";

/** Decodifica un archivo (respeta la orientación EXIF) y lo reduce a `maxSide`. */
export async function decodeFile(file: File, maxSide: number): Promise<{ img: Img; url: string }> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const data = ctx.getImageData(0, 0, w, h);
  const url = await new Promise<string>((r) => c.toBlob((b) => r(URL.createObjectURL(b!)), "image/jpeg", 0.9));
  return { img: { width: w, height: h, data: data.data }, url };
}

/** Convierte el resultado a PNG con la marca de texto "AI-Generated" (chunk tEXt). */
export async function toPngBlob(img: Img): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/png"));
  return addPngText(blob, "AI-Generated", "Mueca (imagen modificada con IA)");
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Uint8Array) {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function addPngText(blob: Blob, keyword: string, text: string): Promise<Blob> {
  const png = new Uint8Array(await blob.arrayBuffer());
  const body = new TextEncoder().encode(`${keyword}\0${text}`);
  const chunk = new Uint8Array(12 + body.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, body.length);
  chunk.set(new TextEncoder().encode("tEXt"), 4);
  chunk.set(body, 8);
  dv.setUint32(8 + body.length, crc32(chunk.subarray(4, 8 + body.length)));
  const at = 8 + 25; // firma (8) + IHDR (4+4+13+4)
  return new Blob([png.subarray(0, at), chunk, png.subarray(at)], { type: "image/png" });
}

export const formatMB = (b: number, precise = false) =>
  precise && b < 10e6 ? `${(b / 1e6).toFixed(1).replace(".", ",")} MB` : `${Math.round(b / 1e6)} MB`;
