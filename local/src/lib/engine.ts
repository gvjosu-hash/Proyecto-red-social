// Cliente del Web Worker: cada petición devuelve una promesa y emite progreso.
import type { AnimResult, Img, Request, SceneFace, WorkerResponse } from "./protocol";

export interface ModelStatus {
  cached: boolean;
  persistent: boolean;
  /** bytes que faltan por descargar (o el total si ya está todo) */
  size: number;
  /** ya había modelos de una versión anterior: solo falta una parte */
  partial: boolean;
  threads: number;
  /** bytes que faltan del modo bebé "desde cero" (se descargan al usarlo por primera vez) */
  babyMissing: number;
  /** el modelo de intercambio puede usar la GPU (WebGPU) */
  gpu: boolean;
}

export type Progress = { label: string; value: number }; // value < 0 = indeterminado
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: (p: Progress) => void };

// ?gpu=off | ?gpu=force | ?gpu=broken (pruebas). Sin parámetro, se respeta la preferencia guardada.
const GPU_PREF = "mueca.gpu";
const gpuParam = new URLSearchParams(location.search).get("gpu") ?? (localStorage.getItem(GPU_PREF) === "off" ? "off" : null);
/** La GPU de este dispositivo ya dio el mismo resultado que la CPU (se comprueba una vez). */
const GPU_OK = "mueca.gpuOk.v1";
export const gpuPreference = {
  enabled: () => localStorage.getItem(GPU_PREF) !== "off",
  set: (on: boolean) => (on ? localStorage.removeItem(GPU_PREF) : localStorage.setItem(GPU_PREF, "off")),
};
let noticeHandler: ((kind: "gpu-failed" | "gpu-verified") => void) | null = null;
export const onNotice = (fn: (kind: "gpu-failed" | "gpu-verified") => void) => (noticeHandler = fn);
const worker = new Worker(new URL("../worker/engine.worker.ts", import.meta.url), {
  type: "module",
  name: gpuParam === "off" ? "gpu-off" : gpuParam === "force" ? "gpu-force" : gpuParam === "broken" ? "gpu-broken" : gpuParam === "mesh" ? "gpu-mesh" : "mueca",
});
const pending = new Map<number, Pending>();
// Con aislamiento entre orígenes (COOP/COEP) hay SharedArrayBuffer: cancelar es inmediato
// aunque el worker esté ocupado calculando y no atienda mensajes.
let cancelFlag = typeof SharedArrayBuffer !== "undefined" ? new Int32Array(new SharedArrayBuffer(4)) : null;
const gpuVerified = localStorage.getItem(GPU_OK) === "1" && !gpuParam;
try {
  worker.postMessage({ type: "init", id: 0, cancelFlag, gpuVerified });
} catch {
  cancelFlag = null; // SharedArrayBuffer existe pero no se puede compartir con el worker
  worker.postMessage({ type: "init", id: 0, cancelFlag, gpuVerified });
}
let nextId = 1;

worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
  const msg = ev.data;
  if (msg.type === "notice") {
    if (msg.kind === "gpu-failed") gpuPreference.set(false); // no volver a intentarlo en este dispositivo
    if (msg.kind === "gpu-verified") return void localStorage.setItem(GPU_OK, "1");
    noticeHandler?.(msg.kind);
    return;
  }
  const p = pending.get(msg.id);
  if (!p) return;
  if (msg.type === "progress") p.onProgress?.({ label: msg.label, value: msg.value });
  else {
    pending.delete(msg.id);
    if (msg.type === "result") p.resolve(msg.data);
    else p.reject(new Error(msg.message));
  }
};
worker.onerror = (e) => {
  for (const p of pending.values()) p.reject(new Error(e.message || "El motor se detuvo (¿memoria insuficiente?)"));
  pending.clear();
};

function call<T>(req: Request, onProgress?: (p: Progress) => void, transfer: Transferable[] = []): Promise<T> {
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
    worker.postMessage({ ...req, id }, transfer);
  });
}

export const engine = {
  status: () => call<ModelStatus>({ type: "status" }),
  download: (onProgress: (p: Progress) => void) => call<null>({ type: "download" }, onProgress),
  addSource: (key: string, image: Img, group: "self" | "a" | "b") => call<{ found: boolean }>({ type: "source", key, image, group }),
  removeSource: (key: string) => call<null>({ type: "removeSource", key }),
  setScene: (image: Img) => call<SceneFace[]>({ type: "scene", image }),
  /** mix: modo "nuestro bebé" (peso de la persona 1); null = cambiar cara */
  swap: (faces: number[], boost: number, color: number, occlusion: boolean, glasses: boolean, sweat: boolean, shape: number, mix: number | null, onProgress: (p: Progress) => void) =>
    call<Img & { ms: number }>({ type: "swap", faces, boost, color, occlusion, glasses, sweat, shape, mix }, onProgress),
  setAnimation: (frames: Img[], delays: number[]) =>
    call<SceneFace[]>({ type: "animScene", frames, delays }, undefined, frames.map((f) => f.data.buffer)),
  swapAnimation: (
    faces: number[], boost: number, color: number, occlusion: boolean, glasses: boolean, sweat: boolean, shape: number, mix: number | null, format: "gif" | "webp",
    step: number, onProgress: (p: Progress) => void,
  ) => call<AnimResult>({ type: "swapAnim", faces, boost, color, occlusion, glasses, sweat, shape, mix, format, step }, onProgress),
  /** Modo bebé "desde cero": fusiona a las dos personas y genera la imagen del niño/a. */
  generateBaby: (mix: number, sex: "boy" | "girl", age: number, seed: number, onProgress: (p: Progress) => void) =>
    call<Img & { ms: number }>({ type: "babyGen", mix, sex, age, seed }, onProgress),
  /** Detiene el trabajo en curso (la promesa termina con el error "Cancelado"). */
  cancel: () => {
    if (cancelFlag) Atomics.store(cancelFlag, 0, 1);
    worker.postMessage({ type: "cancel", id: 0 });
  },
};
