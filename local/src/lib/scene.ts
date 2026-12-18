// Carga de la escena (foto o animación) y del resultado, compartida por los modos.
import { engine } from "./engine";
import { decodeFile, toPngBlob } from "./image";
import { decodeAnimation, isAnimatedFile } from "./anim";
import { isNative, nativeSave, nativeShare } from "./native";
import type { Img, SceneFace } from "./protocol";

export interface Scene {
  kind: "image" | "anim";
  /** imagen que se muestra para elegir caras (en animaciones, el primer fotograma) */
  poster: string;
  /** original para comparar (en animaciones, el archivo animado) */
  original: string;
  width: number;
  height: number;
  faces: SceneFace[];
  frames?: number;
  sourceFrames?: number;
  durationMs?: number;
  format?: "gif" | "webp";
}

export interface Result {
  url: string;
  blob: Blob;
  ms: number;
  ext: "png" | "gif" | "webp";
  frames?: number;
  /** bebé creado desde cero: no hay original con el que comparar */
  generated?: boolean;
}

export async function loadScene(file: File, status: (s: string) => void): Promise<Scene> {
  if (await isAnimatedFile(file)) {
    status("Leyendo la animación…");
    const a = await decodeAnimation(file, (v) => status(`Leyendo la animación… ${Math.round(v * 100)}%`));
    const poster = await imgToUrl(a.frames[0]);
    status("Buscando caras…");
    const faces = await engine.setAnimation(a.frames, a.delays);
    const format = file.type === "image/webp" || /\.webp$/i.test(file.name) ? "webp" : "gif";
    return {
      kind: "anim", poster, original: URL.createObjectURL(file), width: a.width, height: a.height, faces,
      frames: a.delays.length, sourceFrames: a.sourceFrames, durationMs: a.delays.reduce((s, d) => s + d, 0), format,
    };
  }
  status("Buscando caras…");
  const { img, url } = await decodeFile(file, 2048);
  const faces = await engine.setScene(img);
  return { kind: "image", poster: url, original: url, width: img.width, height: img.height, faces };
}

export function freeScene(s: Scene | null) {
  if (!s) return;
  URL.revokeObjectURL(s.poster);
  if (s.original !== s.poster) URL.revokeObjectURL(s.original);
}

/** Índice de la cara más grande (la que se cambia por defecto). */
export const largestFace = (faces: SceneFace[]) => {
  const area = (f: SceneFace) => (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]);
  return faces.reduce((bi, f, i) => (area(f) > area(faces[bi]) ? i : bi), 0);
};

export async function imageResult(out: Img & { ms: number }, generated = false): Promise<Result> {
  const blob = await toPngBlob(out);
  return { url: URL.createObjectURL(blob), blob, ms: out.ms, ext: "png", generated };
}

const fileName = (ext: string) => `mueca-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${ext}`;

/** Guarda el resultado; devuelve un aviso para mostrar (en Android, dónde quedó). */
export async function saveResult(r: Result): Promise<string | null> {
  if (isNative) {
    try {
      return `Guardado en ${await nativeSave(r.blob, fileName(r.ext))}`;
    } catch {
      await nativeShare(r.blob, fileName(r.ext)).catch(() => {}); // sin permiso: que el usuario elija dónde
      return null;
    }
  }
  const a = document.createElement("a");
  a.href = r.url;
  a.download = fileName(r.ext);
  a.click();
  return null;
}

export async function shareResult(r: Result) {
  if (isNative) return void (await nativeShare(r.blob, fileName(r.ext)).catch(() => {}));
  try {
    await navigator.share({ files: [new File([r.blob], fileName(r.ext), { type: r.blob.type })], title: "Hecho con Mueca" });
  } catch {
    /* cancelado */
  }
}

export const canShare = isNative || !!navigator.canShare?.({ files: [new File([], "x.png", { type: "image/png" })] });

async function imgToUrl(img: Img): Promise<string> {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return new Promise((r) => c.toBlob((b) => r(URL.createObjectURL(b!)), "image/jpeg", 0.9));
}

export const secs = (ms: number) => (ms / 1000).toFixed(1).replace(".", ",");
