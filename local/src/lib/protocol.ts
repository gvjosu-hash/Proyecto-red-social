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
  | { id: number; type: "source"; key: string; image: Img }
  | { id: number; type: "removeSource"; key: string }
  | { id: number; type: "scene"; image: Img }
  | { id: number; type: "swap"; faces: number[]; boost: number; color: number; occlusion: boolean };

export type WorkerResponse =
  | { type: "progress"; id: number; label: string; value: number }
  | { type: "result"; id: number; data: unknown }
  | { type: "error"; id: number; message: string };

type Dist<T> = T extends unknown ? Omit<T, "id"> : never;
export type Request = Dist<WorkerRequest>;
