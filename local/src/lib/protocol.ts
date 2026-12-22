// Mensajes entre la interfaz y el Web Worker del motor.
export interface Img {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface SceneFace {
  bbox: [number, number, number, number];
  score: number;
}

export type WorkerRequest =
  | { id: number; type: "status" }
  | { id: number; type: "download" }
  | { id: number; type: "source"; key: string; image: Img; group: "self" | "a" | "b" }
  | { id: number; type: "removeSource"; key: string }
  | { id: number; type: "scene"; image: Img }
  | { id: number; type: "swap"; faces: number[]; boost: number; color: number; occlusion: boolean; glasses: boolean; sweat: boolean; shape: number; mix: number | null }
  | { id: number; type: "animScene"; frames: Img[]; delays: number[] }
  | { id: number; type: "swapAnim"; faces: number[]; boost: number; color: number; occlusion: boolean; glasses: boolean; sweat: boolean; shape: number; mix: number | null; format: "gif" | "webp"; step: number }
  | { id: number; type: "babyGen"; mix: number; sex: "boy" | "girl"; age: number; seed: number }
  | { id: number; type: "cancel" }
  /** bandera de cancelación compartida (si hay SharedArrayBuffer): el worker la lee al instante */
  | { id: number; type: "init"; cancelFlag: Int32Array | null; gpuVerified: boolean };

export interface AnimResult {
  bytes: Uint8Array;
  mime: "image/gif" | "image/webp";
  ms: number;
  frames: number;
}

export type WorkerResponse =
  | { type: "progress"; id: number; label: string; value: number }
  | { type: "result"; id: number; data: unknown }
  | { type: "error"; id: number; message: string }
  | { type: "notice"; id: number; kind: "gpu-failed" | "gpu-verified" };

type Dist<T> = T extends unknown ? Omit<T, "id"> : never;
export type Request = Dist<WorkerRequest>;
