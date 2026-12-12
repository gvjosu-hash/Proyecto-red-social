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
  /** el modelo de intercambio puede usar la GPU (WebGPU) */
  gpu: boolean;
}

export type Progress = { label: string; value: number }; // value < 0 = indeterminado
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: (p: Progress) => void };

const gpuParam = new URLSearchParams(location.search).get("gpu"); // pruebas: ?gpu=off | ?gpu=force
const worker = new Worker(new URL("../worker/engine.worker.ts", import.meta.url), {
  type: "module",
  name: gpuParam === "off" ? "gpu-off" : gpuParam === "force" ? "gpu-force" : "mueca",
});
const pending = new Map<number, Pending>();
// Con aislamiento entre orígenes (COOP/COEP) hay SharedArrayBuffer: cancelar es inmediato
// aunque el worker esté ocupado calculando y no atienda mensajes.
const cancelFlag = self.crossOriginIsolated ? new Int32Array(new SharedArrayBuffer(4)) : null;
worker.postMessage({ type: "init", id: 0, cancelFlag });
let nextId = 1;

worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
  const msg = ev.data;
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
  addSource: (key: string, image: Img) => call<{ found: boolean }>({ type: "source", key, image }),
  removeSource: (key: string) => call<null>({ type: "removeSource", key }),
  setScene: (image: Img) => call<SceneFace[]>({ type: "scene", image }),
  swap: (faces: number[], boost: number, color: number, occlusion: boolean, onProgress: (p: Progress) => void) =>
    call<Img & { ms: number }>({ type: "swap", faces, boost, color, occlusion }, onProgress),
  setAnimation: (frames: Img[], delays: number[]) =>
    call<SceneFace[]>({ type: "animScene", frames, delays }, undefined, frames.map((f) => f.data.buffer)),
  swapAnimation: (
    faces: number[], boost: number, color: number, occlusion: boolean, format: "gif" | "webp", onProgress: (p: Progress) => void,
  ) => call<AnimResult>({ type: "swapAnim", faces, boost, color, occlusion, format }, onProgress),
  /** Detiene el trabajo en curso (la promesa termina con el error "Cancelado"). */
  cancel: () => {
    if (cancelFlag) Atomics.store(cancelFlag, 0, 1);
    worker.postMessage({ type: "cancel", id: 0 });
  },
};
