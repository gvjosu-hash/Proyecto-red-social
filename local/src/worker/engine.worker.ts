/// <reference lib="webworker" />
// Motor de intercambio de caras que corre por completo en el navegador
// (ONNX Runtime Web / WebAssembly) dentro de un Web Worker.
//
//  scrfd_2.5g          detección de caras + 5 puntos
//  arcface_w600k_r50   identidad (embedding 512)
//  inswapper_128_fp16  intercambio de cara 128 px (con "pixel boost" opcional)
//  xseg_1              oclusiones: lo que tapa la cara (botellas, manos, micrófonos…)

import * as ort from "onnxruntime-web/wasm";
import { loadModel, isCached, modelSize, getManifest, persistent } from "./models";
import {
  type Affine, type Pt, type RGBImage,
  arcfaceTemplate, similarity, warpCrop, toCHW, faceMask, matchColor, pasteBack, l2normalize,
  gaussianBlur, resizeMask,
} from "./imaging";
import type { WorkerRequest, WorkerResponse, SceneFace } from "../lib/protocol";

// Runtime servido tal cual desde public/ort (copiado en postinstall).
ort.env.wasm.wasmPaths = "/ort/";
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

const DET = "scrfd_2.5g";
const ARC = "arcface_w600k_r50";
const SWAP = "inswapper_128_fp16";
const EMAP = "inswapper_emap";
const XSEG = "xseg_1";
export const HEAVY = [ARC, SWAP, EMAP, XSEG];

interface Face {
  bbox: [number, number, number, number];
  score: number;
  kps: Pt[];
}

const post = (msg: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

// ---------------------------------------------------------------- sesiones
const sessions = new Map<string, ort.InferenceSession>();
let emap: Float32Array | null = null;

async function session(name: string, id: number, label: string): Promise<ort.InferenceSession> {
  const s = sessions.get(name);
  if (s) return s;
  // Los dos modelos grandes no caben cómodamente a la vez en un teléfono: uno sale cuando entra el otro.
  for (const heavy of [ARC, SWAP]) {
    if (name !== DET && name !== XSEG && heavy !== name && sessions.has(heavy)) {
      await sessions.get(heavy)!.release();
      sessions.delete(heavy);
    }
  }
  const total = await modelSize([name]);
  const cached = await isCached(name);
  let got = 0;
  const bytes = await loadModel(name, (n) => {
    got += n;
    post({ type: "progress", id, label: `Descargando ${label}`, value: got / total });
  });
  post({ type: "progress", id, label: `Preparando ${label}${cached ? "" : " (solo la primera vez)"}…`, value: -1 });
  const created = await ort.InferenceSession.create(bytes, {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  sessions.set(name, created);
  return created;
}

async function getEmap(): Promise<Float32Array> {
  if (!emap) {
    const b = await loadModel(EMAP);
    emap = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
  }
  return emap;
}

// ---------------------------------------------------------------- detección
const DET_SIZE = 640;

async function detect(img: RGBImage, id: number): Promise<Face[]> {
  const det = await session(DET, id, "detector");
  const scale = DET_SIZE / Math.max(img.width, img.height);
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
  const canvas = new OffscreenCanvas(DET_SIZE, DET_SIZE);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, DET_SIZE, DET_SIZE);
  const bmp = await createImageBitmap(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height));
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const px = ctx.getImageData(0, 0, DET_SIZE, DET_SIZE).data;
  const plane = DET_SIZE * DET_SIZE;
  const input = new Float32Array(plane * 3);
  for (let p = 0; p < plane; p++) {
    input[p] = (px[p * 4] - 127.5) / 128;
    input[p + plane] = (px[p * 4 + 1] - 127.5) / 128;
    input[p + 2 * plane] = (px[p * 4 + 2] - 127.5) / 128;
  }
  const out = await det.run({ [det.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, DET_SIZE, DET_SIZE]) });
  const o = det.outputNames.map((n) => out[n].data as Float32Array);
  const faces: Face[] = [];
  [8, 16, 32].forEach((stride, i) => {
    const scores = o[i], boxes = o[i + 3], kps = o[i + 6];
    const fw = DET_SIZE / stride;
    for (let a = 0; a < scores.length; a++) {
      const sc = scores[a];
      if (sc < 0.5) continue;
      const loc = Math.floor(a / 2);
      const cx = (loc % fw) * stride, cy = Math.floor(loc / fw) * stride;
      const b = boxes.subarray(a * 4, a * 4 + 4);
      const k = kps.subarray(a * 10, a * 10 + 10);
      faces.push({
        score: sc,
        bbox: [(cx - b[0] * stride) / scale, (cy - b[1] * stride) / scale, (cx + b[2] * stride) / scale, (cy + b[3] * stride) / scale],
        kps: [0, 1, 2, 3, 4].map((j) => [(cx + k[j * 2] * stride) / scale, (cy + k[j * 2 + 1] * stride) / scale] as Pt),
      });
    }
  });
  return nms(faces, 0.4).sort((p, q) => p.bbox[0] - q.bbox[0]);
}

function nms(faces: Face[], thr: number): Face[] {
  faces.sort((a, b) => b.score - a.score);
  const keep: Face[] = [];
  const area = (f: Face) => (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]);
  for (const f of faces) {
    const ok = keep.every((k) => {
      const ix = Math.max(0, Math.min(f.bbox[2], k.bbox[2]) - Math.max(f.bbox[0], k.bbox[0]));
      const iy = Math.max(0, Math.min(f.bbox[3], k.bbox[3]) - Math.max(f.bbox[1], k.bbox[1]));
      const inter = ix * iy;
      return inter / (area(f) + area(k) - inter) <= thr;
    });
    if (ok) keep.push(f);
  }
  return keep;
}

const largest = (faces: Face[]) =>
  faces.reduce<Face | null>((best, f) => {
    const a = (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]);
    return !best || a > (best.bbox[2] - best.bbox[0]) * (best.bbox[3] - best.bbox[1]) ? f : best;
  }, null);

// ---------------------------------------------------------------- estado
const sources = new Map<string, { img: RGBImage; face: Face }>();
let identity: { key: string; latent: Float32Array } | null = null;
let scene: { img: RGBImage; faces: Face[] } | null = null;

async function sourceLatent(id: number): Promise<Float32Array> {
  const keys = [...sources.keys()].sort().join("|");
  if (identity?.key === keys) return identity.latent;
  if (!sources.size) throw new Error("Añade al menos una foto tuya con la cara visible");
  const arc = await session(ARC, id, "modelo de identidad");
  post({ type: "progress", id, label: "Aprendiendo tu cara…", value: -1 });
  const sum = new Float32Array(512);
  for (const { img, face } of sources.values()) {
    const m = similarity(face.kps, arcfaceTemplate(112));
    const crop = toCHW(warpCrop(img, m, 112), 112, 0.5, 0.5); // (x·255 − 127.5) / 127.5
    const r = await arc.run({ [arc.inputNames[0]]: new ort.Tensor("float32", crop, [1, 3, 112, 112]) });
    const emb = l2normalize(r[arc.outputNames[0]].data as Float32Array);
    for (let i = 0; i < 512; i++) sum[i] += emb[i];
  }
  const emb = l2normalize(sum);
  const E = await getEmap();
  const latent = new Float32Array(512);
  for (let i = 0; i < 512; i++) {
    const e = emb[i];
    if (e === 0) continue;
    const row = i * 512;
    for (let j = 0; j < 512; j++) latent[j] += e * E[row + j];
  }
  identity = { key: keys, latent: l2normalize(latent) };
  return identity.latent;
}

/**
 * Máscara de oclusión (1 = piel visible, 0 = algo delante de la cara) a partir
 * de la escena ORIGINAL, para no pintar la cara nueva encima de una botella, una
 * mano, etc. XSeg trabaja a 256 px con entrada NHWC BGR en [0,1].
 */
async function occlusionMask(img: RGBImage, kps: Pt[], size: number, id: number): Promise<Float32Array> {
  const xs = await session(XSEG, id, "detector de objetos delante de la cara");
  const X = 256;
  const crop = warpCrop(img, similarity(kps, arcfaceTemplate(X)), X); // RGB HWC
  const bgr = new Float32Array(X * X * 3);
  for (let p = 0; p < X * X; p++) {
    bgr[p * 3] = crop[p * 3 + 2];
    bgr[p * 3 + 1] = crop[p * 3 + 1];
    bgr[p * 3 + 2] = crop[p * 3];
  }
  const r = await xs.run({ [xs.inputNames[0]]: new ort.Tensor("float32", bgr, [1, X, X, 3]) });
  const raw = (r[xs.outputNames[0]].data as Float32Array).map((v) => (v < 0 ? 0 : v > 1 ? 1 : v));
  const m = gaussianBlur(resizeMask(raw, X, size), size, (5 * size) / X);
  // misma curva que FaceFusion: (clip(m, 0.5, 1) − 0.5) · 2
  return m.map((v) => (Math.min(1, Math.max(0.5, v)) - 0.5) * 2);
}

async function swap(id: number, faceIdx: number[], boost: number, color: number, occlusion: boolean): Promise<RGBImage> {
  if (!scene) throw new Error("Primero elige la foto de la escena");
  const latent = await sourceLatent(id);
  const sw = await session(SWAP, id, "modelo de intercambio");
  const out: RGBImage = { width: scene.img.width, height: scene.img.height, data: new Uint8ClampedArray(scene.img.data) };
  const k = boost, M = 128, size = M * k;
  const mask = faceMask(size, 0.3, 0);
  const src = new ort.Tensor("float32", latent, [1, 512]);
  const steps = faceIdx.length * k * k;
  let done = 0;
  for (const fi of faceIdx) {
    const face = scene.faces[fi];
    if (!face) continue;
    const m: Affine = similarity(face.kps, arcfaceTemplate(size));
    const crop = warpCrop(scene.img, m, size);
    const fake = new Float32Array(size * size * 3);
    // "pixel boost": k² sub-imágenes entrelazadas de 128 px, cada una por el modelo
    for (let ty = 0; ty < k; ty++) {
      for (let tx = 0; tx < k; tx++) {
        post({ type: "progress", id, label: `Intercambiando cara ${faceIdx.indexOf(fi) + 1} de ${faceIdx.length}…`, value: done / steps });
        const tile = new Float32Array(M * M * 3);
        for (let y = 0; y < M; y++)
          for (let x = 0; x < M; x++) {
            const s = ((y * k + ty) * size + (x * k + tx)) * 3, d = (y * M + x) * 3;
            tile[d] = crop[s]; tile[d + 1] = crop[s + 1]; tile[d + 2] = crop[s + 2];
          }
        const r = await sw.run({
          [sw.inputNames[0]]: new ort.Tensor("float32", toCHW(tile, M), [1, 3, M, M]),
          [sw.inputNames[1]]: src,
        });
        const pred = r[sw.outputNames[0]].data as Float32Array;
        const plane = M * M;
        for (let y = 0; y < M; y++)
          for (let x = 0; x < M; x++) {
            const p = y * M + x, d = ((y * k + ty) * size + (x * k + tx)) * 3;
            fake[d] = pred[p]; fake[d + 1] = pred[p + plane]; fake[d + 2] = pred[p + 2 * plane];
          }
        done++;
      }
    }
    for (let i = 0; i < fake.length; i++) fake[i] = fake[i] < 0 ? 0 : fake[i] > 1 ? 1 : fake[i];
    let faceMaskI = mask;
    if (occlusion) {
      post({ type: "progress", id, label: "Buscando objetos delante de la cara…", value: -1 });
      const occ = await occlusionMask(scene.img, face.kps, size, id);
      faceMaskI = mask.map((v, i) => v * occ[i]);
    }
    const matched = matchColor(fake, crop, faceMaskI, color);
    pasteBack(out, matched, m, faceMaskI, size);
  }
  return out;
}

// ---------------------------------------------------------------- mensajes
self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  const id = req.id;
  try {
    switch (req.type) {
      case "status": {
        await getManifest();
        const missing = (await Promise.all(HEAVY.map(async (n) => ((await isCached(n)) ? null : n)))).filter((n): n is string => !!n);
        post({
          type: "result",
          id,
          data: { cached: !missing.length, persistent, size: await modelSize(missing.length ? missing : HEAVY), partial: missing.length > 0 && missing.length < HEAVY.length, threads: ort.env.wasm.numThreads },
        });
        break;
      }
      case "download": {
        const todo: string[] = [];
        for (const n of HEAVY) if (!(await isCached(n))) todo.push(n);
        const total = await modelSize(todo);
        let got = 0;
        for (const name of todo)
          await loadModel(name, (n) => {
            got += n;
            post({ type: "progress", id, label: "Descargando modelos", value: got / total });
          });
        post({ type: "result", id, data: null });
        break;
      }
      case "source": {
        const faces = await detect(req.image, id);
        const face = largest(faces);
        if (face) sources.set(req.key, { img: req.image, face });
        post({ type: "result", id, data: { found: !!face } });
        break;
      }
      case "removeSource":
        sources.delete(req.key);
        post({ type: "result", id, data: null });
        break;
      case "scene": {
        const faces = await detect(req.image, id);
        scene = { img: req.image, faces };
        const data: SceneFace[] = faces.map((f) => ({ bbox: f.bbox, score: f.score }));
        post({ type: "result", id, data });
        break;
      }
      case "swap": {
        const t0 = performance.now();
        const img = await swap(id, req.faces, req.boost, req.color, req.occlusion);
        post({ type: "result", id, data: { width: img.width, height: img.height, data: img.data, ms: performance.now() - t0 } }, [img.data.buffer]);
        break;
      }
    }
  } catch (e) {
    post({ type: "error", id, message: e instanceof Error ? e.message : String(e) });
  }
};
