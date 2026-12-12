/** Espejo de `backend/app/schemas.py`. */

export type MediaKind = "image" | "video";
export type Quality = "fast" | "balanced" | "ultra";
export type JobStatus = "queued" | "running" | "done" | "error";
export type EnhancerName = "gfpgan_1.4" | "codeformer" | "none";

export interface TargetFace {
  id: number;
  bbox: [number, number, number, number];
  score: number;
  thumb_url: string;
  age: number | null;
  gender: "M" | "F" | null;
}

export interface TargetMedia {
  id: string;
  name: string;
  kind: MediaKind;
  url: string;
  preview_url: string;
  width: number;
  height: number;
  duration: number | null;
  faces: TargetFace[];
  created_at: string;
  template: boolean;
}

export interface SourceIdentity {
  id: string;
  name: string;
  thumb_url: string;
  photos: number;
  faces_found: number;
  created_at: string;
}

export interface Template {
  name: string;
  url: string;
}

export interface FacePair {
  target_face_id: number;
  source_id: string;
}

export interface SwapOptions {
  enhancer?: EnhancerName | null;
  enhancer_blend?: number | null;
  pixel_boost?: 1 | 2 | 4 | null;
  color_match?: number | null;
  mask_blur?: number | null;
  region_mask?: boolean | null;
}

export interface JobCreate {
  target_id: string;
  pairs: FacePair[];
  quality: Quality;
  options?: SwapOptions | null;
  consent: boolean;
}

export interface Job {
  id: string;
  status: JobStatus;
  progress: number;
  stage: string;
  target_id: string;
  kind: MediaKind;
  quality: Quality;
  pairs: FacePair[];
  options: SwapOptions | null;
  result_url: string | null;
  preview_url: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  duration_ms: number | null;
}

export interface ModelInfo {
  name: string;
  kind: string;
  available: boolean;
  size_mb: number;
  license: string;
  description: string;
}

export interface Health {
  status: "ok";
  device: string;
  providers: string[];
  queue_mode: string;
  models: ModelInfo[];
  require_consent: boolean;
  limits: Record<string, number>;
}
