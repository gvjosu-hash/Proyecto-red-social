/// <reference lib="webworker" />
// Motor de intercambio de caras que corre por completo en el navegador
// (ONNX Runtime Web / WebAssembly) dentro de un Web Worker.
//
//  retinaface_10g      detección de caras + 5 puntos (SCRFD 10g)
//  arcface_w600k_r50   identidad (embedding 512)
//  inswapper_128_fp16w intercambio de cara 128 px (con "pixel boost" opcional)
//  xseg_1              oclusiones: lo que tapa la cara (botellas, manos, micrófonos…)
//  bisenet_resnet_18   segmentación facial: localiza los lentes de la escena para conservarlos
//  e4e_encoder_int8    codificador: la foto de cada padre → su "modelo" (latente W+) del generador
//  sg2_mapping/synthesis  generador de caras StyleGAN2: fusiona los modelos y crea al niño/a desde cero

import type * as Ort from "onnxruntime-web/wasm";
import { loadModel, isCached, modelSize, getManifest, persistent, pruneCache } from "./models";
import {
  type Affine, type Pt, type RGBImage,
  arcfaceTemplate, similarity, warpCrop, toCHW, faceMask, matchColor, pasteBack, l2normalize,
  gaussianBlur, resizeMask, lightness, dilate,
} from "./imaging";
import type { WorkerRequest, WorkerResponse, SceneFace } from "../lib/protocol";
import { canEncodeWebp, encodeGif, encodeWebp } from "./encode";
import { applyDelta, decodeLandmarks, landmarkCrop, LMK_SIZE, shapeDelta, type Shape, userShape, warpFace } from "./reshape";

// ---------------------------------------------------------------- runtime
// Con GPU compatible (WebGPU: Chrome/Edge en Android y escritorio, Safari 26+) se
// carga la versión WebGPU de ONNX Runtime y el modelo de intercambio corre en la
// GPU, muchas veces más rápido. Sin ella, WebAssembly multihilo en la CPU.
// Forzar para pruebas: ?gpu=off | ?gpu=force (admite GPU emulada por software).
let ort: typeof Ort;
let gpu = false;

async function detectGpu(): Promise<boolean> {
  const mode = self.name; // "gpu-off" | "gpu-force" | "gpu-broken" (pruebas) | otro
  if (mode === "gpu-broken") return true;
  if (mode === "gpu-mesh") return "gpu" in navigator && !!(await (navigator as unknown as { gpu: GPU }).gpu.requestAdapter().catch(() => null));
  if (mode === "gpu-off" || !("gpu" in navigator)) return false;
  try {
    const adapter = await (navigator as unknown as { gpu: GPU }).gpu.requestAdapter();
    if (!adapter) return false;
    const info = adapter.info;
    const software = /swiftshader|llvmpipe|fallback/i.test(`${info?.architecture} ${info?.description}`) ||
      (adapter as unknown as { isFallbackAdapter?: boolean }).isFallbackAdapter === true;
    return mode === "gpu-force" || !software;
  } catch {
    return false;
  }
}

const ortReady = (async () => {
  gpu = await detectGpu();
  ort = gpu ? ((await import("onnxruntime-web/webgpu")) as unknown as typeof Ort) : await import("onnxruntime-web/wasm");
  // Runtime servido tal cual desde public/ort (copiado en postinstall).
  ort.env.wasm.wasmPaths = "/ort/";
  // Varios hilos necesitan SharedArrayBuffer: en el navegador solo existe con aislamiento entre orígenes
  // (COOP/COEP); en la app de Android (WebView) suele estar disponible sin más.
  ort.env.wasm.numThreads = typeof SharedArrayBuffer !== "undefined" ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
})();

const DET = "retinaface_10g"; // SCRFD 10g: bastante más fiable que el 2.5g con caras pequeñas, giradas o borrosas
const ARC = "arcface_w600k_r50";
const SWAP = "inswapper_128_fp16w"; // pesos fp16, cálculo fp32 (funciona en cualquier GPU)
const EMAP = "inswapper_emap";
const XSEG = "xseg_1";
const PARSER = "bisenet_resnet_18";
const GEN_MAP = "sg2_mapping_fp16w";
const GEN_SYN = "sg2_synthesis_fp16w";
const ENC = "e4e_encoder_int8";
const ENC_DATA = "e4e_encoder_int8_data"; // pesos del codificador (archivo de datos externo del grafo)
const BABY_FIT = "baby_latent"; // direcciones de edad y sexo del generador (ver scripts/stylegan)
const LMK = "landmark_106"; // 106 puntos faciales (InsightFace 2d106det): forma de la cara
export const HEAVY = [DET, ARC, SWAP, EMAP, XSEG, PARSER, LMK];
/** Modo bebé "desde cero": se descargan la primera vez que se usa (~350 MB). */
const BABY_MODELS = [ENC, ENC_DATA, GEN_MAP, GEN_SYN, BABY_FIT];

interface Face {
  bbox: [number, number, number, number];
  score: number;
  kps: Pt[];
  /** false si ya se sabe que no lleva lentes (en animaciones, por el primer fotograma) */
  glasses?: boolean;
}

const post = (msg: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

// ---------------------------------------------------------------- sesiones
const sessions = new Map<string, Ort.InferenceSession>();
/** Modelos que se benefician de la GPU (el detector es pequeño y va mejor en CPU). */
// Solo el modelo de intercambio (≈90 % del tiempo) va a la GPU, y su salida se valida:
// algunos chips de móvil calculan mal con WebGPU ("malla de colores").
const GPU_MODELS = new Set([SWAP]);
/** Modelos pequeños: cargarlos no obliga a liberar los grandes (p. ej. el de intercambio en cada fotograma). */
const LIGHT = new Set([DET, XSEG, GEN_MAP, PARSER, LMK]);
const backends = new Map<string, string>();
let emap: Float32Array | null = null;

async function session(name: string, id: number, label: string): Promise<Ort.InferenceSession> {
  const s = sessions.get(name);
  if (s) return s;
  // Los dos modelos grandes no caben cómodamente a la vez en un teléfono: uno sale cuando entra el otro.
  for (const heavy of [ARC, SWAP, GEN_SYN, ENC]) {
    if (!LIGHT.has(name) && heavy !== name && sessions.has(heavy)) {
      await sessions.get(heavy)!.release();
      sessions.delete(heavy);
    }
  }
  const files = name === ENC ? [ENC, ENC_DATA] : [name];
  const total = await modelSize(files);
  const cached = (await Promise.all(files.map(isCached))).every(Boolean);
  let got = 0;
  const onBytes = (n: number) => {
    got += n;
    post({ type: "progress", id, label: `Descargando ${label}`, value: got / total });
  };
  const bytes = await loadModel(name, onBytes);
  // El grafo del codificador lleva los pesos en un archivo aparte
  const extra = name === ENC ? { externalData: [{ path: "e4e_encoder_int8.onnx.data", data: await loadModel(ENC_DATA, onBytes) }] } : {};
  post({ type: "progress", id, label: `Preparando ${label}${cached ? "" : " (solo la primera vez)"}…`, value: -1 });
  let created: Ort.InferenceSession | null = null;
  if (gpu && GPU_MODELS.has(name)) {
    try {
      created = await ort.InferenceSession.create(bytes, { executionProviders: ["webgpu"], graphOptimizationLevel: "all", ...extra });
      backends.set(name, "webgpu");
    } catch (e) {
      console.warn(`[mueca] ${name} no pudo usar la GPU; se usa la CPU`, e);
    }
  }
  if (!created) {
    created = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "all", ...extra });
    backends.set(name, "wasm");
  }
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

/**
 * Detecta caras con puntuación ≥ `thr`. Con `rect` [x0, y0, x1, y1] solo mira esa
 * zona, ampliada a 640 px: así se encuentran caras pequeñas cerca de donde estaban.
 */
async function detect(img: RGBImage, id: number, thr = 0.5, rect?: [number, number, number, number]): Promise<Face[]> {
  const det = await session(DET, id, "detector");
  const [rx, ry, rx1, ry1] = rect ?? [0, 0, img.width, img.height];
  const rw = rx1 - rx, rh = ry1 - ry;
  const scale = DET_SIZE / Math.max(rw, rh);
  const w = Math.round(rw * scale), h = Math.round(rh * scale);
  const canvas = new OffscreenCanvas(DET_SIZE, DET_SIZE);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, DET_SIZE, DET_SIZE);
  const bmp = await createImageBitmap(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height));
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, rx, ry, rw, rh, 0, 0, w, h);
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
      if (sc < thr) continue;
      const loc = Math.floor(a / 2);
      const cx = (loc % fw) * stride, cy = Math.floor(loc / fw) * stride;
      const b = boxes.subarray(a * 4, a * 4 + 4);
      const k = kps.subarray(a * 10, a * 10 + 10);
      faces.push({
        score: sc,
        bbox: [
          rx + (cx - b[0] * stride) / scale, ry + (cy - b[1] * stride) / scale,
          rx + (cx + b[2] * stride) / scale, ry + (cy + b[3] * stride) / scale,
        ],
        kps: [0, 1, 2, 3, 4].map((j) => [rx + (cx + k[j * 2] * stride) / scale, ry + (cy + k[j * 2 + 1] * stride) / scale] as Pt),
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
/** Fotos de origen. group: "self" = cambiar cara; "a" / "b" = las dos personas del modo bebé. */
type Group = "self" | "a" | "b";
const sources = new Map<string, { img: RGBImage; face: Face; group: Group }>();
const groupCache = new Map<Group, { key: string; emb: Float32Array }>();
let scene: { img: RGBImage; faces: Face[] } | null = null;

/** Embedding ArcFace normalizado de una cara (5 puntos) de `img`. */
async function embedFace(img: RGBImage, kps: Pt[], id: number): Promise<Float32Array> {
  const arc = await session(ARC, id, "modelo de identidad");
  const crop = toCHW(warpCrop(img, similarity(kps, arcfaceTemplate(112)), 112), 112, 0.5, 0.5); // (x·255 − 127.5) / 127.5
  const r = await arc.run({ [arc.inputNames[0]]: new ort.Tensor("float32", crop, [1, 3, 112, 112]) });
  return l2normalize(r[arc.outputNames[0]].data as Float32Array);
}
const dot = (a: Float32Array, b: Float32Array) => a.reduce((s, v, i) => s + v * b[i], 0);

/** Identidad media (normalizada) de las fotos de un grupo, o null si no hay ninguna. */
async function groupEmbedding(group: Group, id: number): Promise<Float32Array | null> {
  const list = [...sources.entries()].filter(([, s]) => s.group === group).sort(([a], [b]) => (a < b ? -1 : 1));
  if (!list.length) return null;
  const key = list.map(([k]) => k).join("|");
  const hit = groupCache.get(group);
  if (hit?.key === key) return hit.emb;
  post({ type: "progress", id, label: group === "self" ? "Aprendiendo tu cara…" : "Aprendiendo las caras…", value: -1 });
  const sum = new Float32Array(512);
  for (const [, { img, face }] of list) {
    const emb = await embedFace(img, face.kps, id);
    for (let i = 0; i < 512; i++) sum[i] += emb[i];
  }
  const emb = l2normalize(sum);
  groupCache.set(group, { key, emb });
  return emb;
}

/** Embedding de identidad → vector latente que espera el modelo de intercambio (× emap). */
async function toLatent(emb: Float32Array): Promise<Ort.Tensor> {
  const E = await getEmap();
  const latent = new Float32Array(512);
  for (let i = 0; i < 512; i++) {
    const e = emb[i];
    if (e === 0) continue;
    const row = i * 512;
    for (let j = 0; j < 512; j++) latent[j] += e * E[row + j];
  }
  return new ort.Tensor("float32", l2normalize(latent), [1, 512]);
}

/**
 * Modo "nuestro bebé". La identidad de cada niño/a de la escena es
 *   normalize( β·normalize(w·A + (1−w)·B) + (1−β)·C )
 * con A y B las dos personas y C la propia cara del niño/a de la foto base: esa
 * parte de C conserva los rasgos infantiles (sin ella salen rasgos de adulto, p.
 * ej. barba). El efecto de w es muy brusco (con w = 0.65 ya domina una persona),
 * así que la interfaz solo ofrece 0.42…0.58.
 */
const BABY_BETA = 0.75;

/** Un vector latente por cara elegida (en animaciones: según el primer fotograma). */
async function latentsFor(id: number, faces: Face[], opts: SwapOpts): Promise<Ort.Tensor[]> {
  if (opts.mix === null) {
    const self = await groupEmbedding("self", id);
    if (!self) throw new Error("Añade al menos una foto tuya con la cara visible");
    const l = await toLatent(self);
    return faces.map(() => l);
  }
  const [a, b] = [await groupEmbedding("a", id), await groupEmbedding("b", id)];
  if (!a || !b) throw new Error("Añade una foto con la cara visible de cada persona");
  const w = Math.min(1, Math.max(0, opts.mix));
  const parents = l2normalize(a.map((v, i) => w * v + (1 - w) * b[i]));
  const out: Ort.Tensor[] = [];
  for (const f of faces) {
    const child = await embedFace(scene!.img, f.kps, id);
    out.push(await toLatent(l2normalize(parents.map((v, i) => BABY_BETA * v + (1 - BABY_BETA) * child[i]))));
  }
  return out;
}

/**
 * Máscara de oclusión (1 = piel visible, 0 = algo delante de la cara) a partir
 * de la escena ORIGINAL, para no pintar la cara nueva encima de una botella, una
 * mano, etc. XSeg trabaja a 256 px con entrada NHWC BGR en [0,1].
 */
/**
 * XSeg toma a veces gotas de sudor o brillos por objetos delante de la cara y deja
 * ahí trozos de la escena (gotas cortadas). Se ignoran las manchas pequeñas y
 * compactas; los objetos grandes o alargados (manos, botellas, pajitas) se respetan.
 */
function dropSmallOccluders(m: Float32Array, X: number): Float32Array {
  const out = m.slice();
  const seen = new Uint8Array(X * X);
  const maxArea = X * X * 0.006, maxSide = X * 0.08;
  const stack: number[] = [];
  for (let s0 = 0; s0 < X * X; s0++) {
    if (seen[s0] || m[s0] >= 0.5) continue;
    const comp: number[] = [];
    let x0 = X, x1 = 0, y0 = X, y1 = 0;
    stack.push(s0);
    seen[s0] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      comp.push(p);
      const x = p % X, y = (p / X) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const q of [x > 0 ? p - 1 : -1, x < X - 1 ? p + 1 : -1, y > 0 ? p - X : -1, y < X - 1 ? p + X : -1])
        if (q >= 0 && !seen[q] && m[q] < 0.5) (seen[q] = 1), stack.push(q);
    }
    if (comp.length < maxArea && x1 - x0 < maxSide && y1 - y0 < maxSide) for (const p of comp) out[p] = 1;
  }
  return out;
}

async function occlusionMask(img: RGBImage, kps: Pt[], size: number, id: number, keepSmall = true): Promise<Float32Array> {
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
  let raw = (r[xs.outputNames[0]].data as Float32Array).map((v) => (v < 0 ? 0 : v > 1 ? 1 : v));
  if (keepSmall === false) raw = dropSmallOccluders(raw, X) as typeof raw;
  const m = gaussianBlur(resizeMask(raw, X, size), size, (5 * size) / X);
  // misma curva que FaceFusion: (clip(m, 0.5, 1) − 0.5) · 2
  return m.map((v) => (Math.min(1, Math.max(0.5, v)) - 0.5) * 2);
}

/**
 * Zona de lentes (clase 6 de BiSeNet/CelebAMask-HQ) en el recorte alineado de la
 * escena original, a `size` px, dilatada y suavizada. null si no hay lentes.
 */
/**
 * Segmentación facial (BiSeNet, clases de CelebAMask-HQ) del recorte alineado a
 * 512 px: una clase por píxel (1 piel, 6 lentes, 10 nariz…).
 */
async function parseFace(img: RGBImage, kps: Pt[], id: number): Promise<Uint8Array> {
  const parser = await session(PARSER, id, "detector de lentes y piel");
  const P = 512;
  const crop = warpCrop(img, similarity(kps, arcfaceTemplate(P)), P);
  const plane = P * P, input = new Float32Array(plane * 3);
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let p = 0; p < plane; p++) for (let c = 0; c < 3; c++) input[p + c * plane] = (crop[p * 3 + c] - mean[c]) / std[c];
  const r = await parser.run({ [parser.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, P, P]) });
  const logits = r[parser.outputNames[0]].data as Float32Array; // [1, 19, P, P]
  const labels = new Uint8Array(plane);
  for (let p = 0; p < plane; p++) {
    let best = 0, bv = logits[p];
    for (let c = 1; c < 19; c++) if (logits[c * plane + p] > bv) (bv = logits[c * plane + p]), (best = c);
    labels[p] = best;
  }
  return labels;
}
const PARSE_SIZE = 512;
const PARSE_EVERY = 4;

/** Máscara (a `size` px) de las clases indicadas. */
function classMask(labels: Uint8Array, classes: number[], size: number): Float32Array {
  const m = new Float32Array(labels.length);
  for (let p = 0; p < m.length; p++) if (classes.includes(labels[p])) m[p] = 1;
  return resizeMask(m, PARSE_SIZE, size);
}

/** Zona de lentes, dilatada y suavizada; null si no hay lentes. */
function glassesMaskFrom(labels: Uint8Array, size: number): Float32Array | null {
  let count = 0;
  for (let p = 0; p < labels.length; p++) if (labels[p] === 6) count++;
  if (count < labels.length * 0.004) return null;
  const m = classMask(labels, [6], size);
  return gaussianBlur(dilate(m, size, Math.max(1, Math.round((2 * size) / 256))), size, (2 * size) / 256);
}

async function glassesMask(img: RGBImage, kps: Pt[], size: number, id: number): Promise<Float32Array | null> {
  return glassesMaskFrom(await parseFace(img, kps, id), size);
}

/**
 * Sudor, gotas y brillos de la escena. El modelo de intercambio genera piel nueva
 * y borra estos detalles (o deja trozos: gotas cortadas). Aquí se toman los
 * detalles finos (paso alto) del original donde hay brillos —lo característico
 * de una gota o de la piel mojada— y se ponen sobre la cara nueva, solo en piel y
 * nariz: así no se copian cejas, ojos, labios ni barba de la otra persona.
 */
function transferSweat(fake: Float32Array, crop: Float32Array, skin: Float32Array, size: number): Float32Array {
  const sigma = size / 64; // escala de una gota
  const n = size * size;
  const blurRGB = (src: Float32Array) => {
    const out = new Float32Array(src.length), ch = new Float32Array(n);
    for (let c = 0; c < 3; c++) {
      for (let p = 0; p < n; p++) ch[p] = src[p * 3 + c];
      const b = gaussianBlur(ch, size, sigma);
      for (let p = 0; p < n; p++) out[p * 3 + c] = b[p];
    }
    return out;
  };
  const bo = blurRGB(crop), bf = blurRGB(fake);
  const Lo = lightness(crop), Lbo = lightness(bo), Lf = lightness(fake), Lbf = lightness(bf);
  // brillos: el original es bastante más claro que su entorno y la cara nueva no
  let hl: Float32Array = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const ho = Lo[p] - Lbo[p], hf = Lf[p] - Lbf[p];
    hl[p] = Math.min(1, Math.max(0, (ho - Math.max(hf, 0) - 3) / 5));
  }
  // la gota entera (cuerpo y borde oscuro) alrededor de cada brillo
  hl = gaussianBlur(dilate(hl, size, Math.max(1, Math.round(sigma * 1.5))), size, sigma * 0.6);
  const sk = gaussianBlur(skin, size, sigma * 0.5);
  const out = new Float32Array(fake.length);
  for (let p = 0; p < n; p++) {
    const w = Math.min(1, hl[p] * 1.4) * sk[p];
    for (let c = 0; c < 3; c++) {
      const i = p * 3 + c;
      // baja frecuencia de la cara nueva + detalle fino del original
      out[i] = Math.min(1, Math.max(0, fake[i] + w * (crop[i] - bo[i] - (fake[i] - bf[i]))));
    }
  }
  return out;
}

/**
 * Devuelve la montura (y cristales oscuros) del original sobre el resultado: dentro
 * de la zona de lentes, donde el original es claramente MÁS OSCURO que la cara
 * nueva. El modelo de intercambio tiende a desvanecer la montura; los ojos, en
 * cambio, se oscurecen igual en ambos y no se recuperan (siguen siendo los tuyos).
 */
function restoreGlasses(fake: Float32Array, crop: Float32Array, g: Float32Array, size: number): Float32Array {
  const Lf = lightness(fake), Lo = lightness(crop);
  let a: Float32Array = new Float32Array(size * size);
  for (let p = 0; p < a.length; p++) a[p] = Math.min(1, Math.max(0, (Lf[p] - Lo[p] - 4.7) / 9.8));
  a = gaussianBlur(a, size, (0.8 * size) / 256);
  const out = new Float32Array(fake.length);
  for (let p = 0; p < a.length; p++) {
    const w = a[p] * g[p];
    for (let c = 0; c < 3; c++) out[p * 3 + c] = fake[p * 3 + c] * (1 - w) + crop[p * 3 + c] * w;
  }
  return out;
}

interface SwapOpts {
  boost: number;
  color: number;
  occlusion: boolean;
  glasses: boolean;
  /** conservar sudor, gotas y brillos de la escena */
  sweat: boolean;
  /** modo "nuestro bebé": peso de la persona 1 (0…1); null = intercambio normal */
  mix: number | null;
  /** cuánto se adapta la forma de la cara de la escena a la del usuario (0…1) */
  shape: number;
}

/** 106 puntos faciales de la cara dentro de `bbox`. */
async function landmarks(img: RGBImage, bbox: Face["bbox"], id: number): Promise<Shape> {
  const lm = await session(LMK, id, "puntos faciales");
  const c = landmarkCrop(bbox);
  const crop = warpCrop(img, c.m, LMK_SIZE);
  const input = toCHW(crop, LMK_SIZE, 0, 1 / 255); // RGB 0…255: el modelo normaliza dentro
  const r = await lm.run({ [lm.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, LMK_SIZE, LMK_SIZE]) });
  return decodeLandmarks(r[lm.outputNames[0]].data as Float32Array, c);
}

const shapeCache = { key: "", shape: null as Shape | null };
/** Forma de la cara del usuario, medida en sus fotos. */
async function selfShape(id: number): Promise<Shape | null> {
  const list = [...sources.entries()].filter(([, s]) => s.group === "self").sort(([a], [b]) => (a < b ? -1 : 1));
  const key = list.map(([k]) => k).join("|");
  if (shapeCache.key !== key) {
    const shapes: Shape[] = [];
    for (const [, { img, face }] of list) shapes.push(await landmarks(img, face.bbox, id));
    shapeCache.key = key;
    shapeCache.shape = userShape(shapes);
  }
  return shapeCache.shape;
}

/**
 * Deforma la escena para que la cara tenga (en parte) la forma de la del usuario.
 * `prev`: desplazamiento del fotograma anterior (animaciones), para suavizarlo.
 */
async function reshape(
  img: RGBImage, face: Face, user: Shape, strength: number, id: number, prev?: Shape | null,
): Promise<{ img: RGBImage; face: Face; delta: Shape | null }> {
  const t = performance.now();
  const L = await landmarks(img, face.bbox, id);
  let D = shapeDelta(L, user, strength);
  if (prev) {
    const cur = D ?? new Float64Array(212);
    D = cur.map((v, i) => 0.5 * v + 0.5 * prev[i]) as Shape;
  }
  if (!D) return { img, face, delta: null };
  const w = warpFace(img, L, applyDelta(L, D), face.bbox);
  tick("shape", t);
  return { img: w.image, face: { ...face, kps: face.kps.map(w.forward) }, delta: D };
}

/** Tiempos acumulados por etapa (ms), para diagnosticar rendimiento. */
export const stats: Record<string, number> = {};
const tick = (k: string, t0: number) => (stats[k] = (stats[k] ?? 0) + performance.now() - t0);

class Cancelled extends Error {
  constructor() {
    super("Cancelado");
  }
}
let cancelFlag: Int32Array | null = null;
let cancelMsg = false;
const cancelled = () => cancelMsg || (!!cancelFlag && Atomics.load(cancelFlag, 0) === 1);
const resetCancel = () => {
  cancelMsg = false;
  if (cancelFlag) Atomics.store(cancelFlag, 0, 0);
};

/** Cambia una cara de `img` y la pega en `out` (in situ). */
/**
 * ¿La salida del modelo es una cara plausible? Una salida correcta conserva la
 * estructura y la iluminación del recorte (correlación ≥ 0,9 a 8×8 px) y una
 * textura parecida; la "malla de colores" o el ruido de una GPU que calcula mal
 * dan correlación ≈ 0 y ×10–25 de alta frecuencia.
 */
function plausibleOutput(inputHWC: Float32Array, predCHW: Float32Array, M: number): boolean {
  const plane = M * M;
  const gIn = new Float32Array(plane), gOut = new Float32Array(plane);
  let mean = [0, 0, 0], meanIn = [0, 0, 0];
  for (let p = 0; p < plane; p++) {
    const r = predCHW[p], g = predCHW[p + plane], b = predCHW[p + 2 * plane];
    if (!Number.isFinite(r + g + b)) return false;
    gOut[p] = 0.299 * r + 0.587 * g + 0.114 * b;
    gIn[p] = 0.299 * inputHWC[p * 3] + 0.587 * inputHWC[p * 3 + 1] + 0.114 * inputHWC[p * 3 + 2];
    mean = [mean[0] + r, mean[1] + g, mean[2] + b];
    meanIn = [meanIn[0] + inputHWC[p * 3], meanIn[1] + inputHWC[p * 3 + 1], meanIn[2] + inputHWC[p * 3 + 2]];
  }
  for (let c = 0; c < 3; c++) if (Math.abs(mean[c] - meanIn[c]) / plane > 0.25) return false;
  const pool = (g: Float32Array) => {
    const o = new Float32Array(64), s = M / 8;
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) o[Math.floor(y / s) * 8 + Math.floor(x / s)] += g[y * M + x];
    return o;
  };
  const a = pool(gIn), b = pool(gOut);
  const ma = a.reduce((x, y) => x + y) / 64, mb = b.reduce((x, y) => x + y) / 64;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < 64; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  const corr = da > 1e-6 && db > 1e-6 ? num / Math.sqrt(da * db) : da <= 1e-6 ? 1 : 0;
  const hf = (g: Float32Array) => {
    let t = 0;
    for (let y = 1; y < M - 1; y++)
      for (let x = 1; x < M - 1; x++) {
        const i = y * M + x;
        t += Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - M] - g[i + M]);
      }
    return t;
  };
  const ratio = hf(gOut) / (hf(gIn) + 1e-3);
  let sd = 0;
  const mo = gOut.reduce((x, y) => x + y) / plane;
  for (const v of gOut) sd += (v - mo) ** 2;
  sd = Math.sqrt(sd / plane);
  return corr >= 0.6 && ratio <= 2.5 && ratio >= 0.25 && sd >= 0.03;
}

let gpuVerified = false;

/**
 * Comprobación definitiva de la GPU, una sola vez por dispositivo: el mismo recorte
 * se calcula también en la CPU y se comparan. Algunos controladores de teléfono dan
 * una salida que "parece" una cara (pasa plausibleOutput) pero con una malla o
 * deformaciones encima; la CPU es la referencia exacta.
 */
async function gpuMatchesCpu(bytesInput: Float32Array, latent: Ort.Tensor, gpuPred: Float32Array, M: number): Promise<boolean> {
  const cpu = await ort.InferenceSession.create(await loadModel(SWAP, () => {}), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
  try {
    const r = await cpu.run({ [cpu.inputNames[0]]: new ort.Tensor("float32", bytesInput, [1, 3, M, M]), [cpu.inputNames[1]]: latent });
    const ref = r[cpu.outputNames[0]].data as Float32Array;
    let sum = 0, big = 0;
    for (let i = 0; i < ref.length; i++) {
      const d = Math.abs(Math.min(1, Math.max(0, ref[i])) - Math.min(1, Math.max(0, gpuPred[i])));
      sum += d;
      if (d > 0.1) big++;
    }
    const mae = sum / ref.length, frac = big / ref.length;
    console.info(`[mueca] GPU frente a CPU: error medio ${mae.toFixed(4)}, píxeles muy distintos ${(frac * 100).toFixed(2)} %`);
    return mae < 0.012 && frac < 0.01;
  } finally {
    await cpu.release().catch(() => {});
  }
}

/** La GPU ha dado una salida imposible: se abandona y se sigue en la CPU. */
async function abandonGpu(id: number) {
  gpu = false;
  const s = sessions.get(SWAP);
  sessions.delete(SWAP);
  await s?.release().catch(() => {});
  console.warn("[mueca] la GPU dio un resultado incorrecto; se continúa en la CPU");
  post({ type: "notice", id, kind: "gpu-failed" });
}

async function swapFace(
  img: RGBImage, out: RGBImage, face: Face, latent: Ort.Tensor, opts: SwapOpts, id: number, onTile?: () => void,
  parseCache?: { labels: Uint8Array | null; age: number },
) {
  let sw = await session(SWAP, id, "modelo de intercambio");
  const k = opts.boost, M = 128, size = M * k;
  const m: Affine = similarity(face.kps, arcfaceTemplate(size));
  const crop = warpCrop(img, m, size);
  const fake = new Float32Array(size * size * 3);
  // "pixel boost": k² sub-imágenes entrelazadas de 128 px, cada una por el modelo
  for (let ty = 0; ty < k; ty++) {
    for (let tx = 0; tx < k; tx++) {
      if (cancelled()) throw new Cancelled();
      const tile = new Float32Array(M * M * 3);
      for (let y = 0; y < M; y++)
        for (let x = 0; x < M; x++) {
          const s = ((y * k + ty) * size + (x * k + tx)) * 3, d = (y * M + x) * 3;
          tile[d] = crop[s]; tile[d + 1] = crop[s + 1]; tile[d + 2] = crop[s + 2];
        }
      const ts = performance.now();
      const input = toCHW(tile, M);
      const run = async () =>
        (await sw.run({ [sw.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, M, M]), [sw.inputNames[1]]: latent }))[
          sw.outputNames[0]
        ].data as Float32Array;
      let pred = await run();
      if (backends.get(SWAP) !== "webgpu") {
        if (!plausibleOutput(tile, pred, M)) console.warn("[mueca] salida dudosa en CPU (solo diagnóstico)");
      } else {
        if (self.name === "gpu-broken") pred = pred.map((_, i) => ((i * 7919) % 13) / 12); // simulación para pruebas
        if (self.name === "gpu-mesh") pred = pred.map((v, i) => v + ((((i % M) >> 3) + ((i / M) >> 3)) % 2 ? 0.04 : -0.04)); // malla sutil (pruebas)
        let ok = plausibleOutput(tile, pred, M);
        if (ok && !gpuVerified) {
          post({ type: "progress", id, label: "Comprobando la GPU de este teléfono (solo la primera vez)…", value: -1 });
          ok = await gpuMatchesCpu(input, latent, pred, M);
          if (ok) {
            gpuVerified = true;
            post({ type: "notice", id, kind: "gpu-verified" });
          }
        }
        if (!ok) {
          await abandonGpu(id);
          sw = await session(SWAP, id, "modelo de intercambio");
          pred = await run();
        }
      }
      tick("swap", ts);
      const plane = M * M;
      for (let y = 0; y < M; y++)
        for (let x = 0; x < M; x++) {
          const p = y * M + x, d = ((y * k + ty) * size + (x * k + tx)) * 3;
          fake[d] = pred[p]; fake[d + 1] = pred[p + plane]; fake[d + 2] = pred[p + 2 * plane];
        }
      onTile?.();
    }
  }
  for (let i = 0; i < fake.length; i++) fake[i] = fake[i] < 0 ? 0 : fake[i] > 1 ? 1 : fake[i];
  let mask = baseMask(size);
  if (opts.occlusion) {
    const tx = performance.now();
    const occ = await occlusionMask(img, face.kps, size, id, !opts.sweat);
    tick("xseg", tx);
    mask = mask.map((v, i) => v * occ[i]);
  }
  const tp = performance.now();
  let result = matchColor(fake, crop, mask, opts.color);
  const wantGlasses = opts.glasses && face.glasses !== false;
  if (wantGlasses || opts.sweat) {
    const tg = performance.now();
    // En animaciones la segmentación (en coordenadas de la cara alineada, casi igual
    // de un fotograma al siguiente) se recalcula solo cada PARSE_EVERY fotogramas.
    let labels: Uint8Array;
    if (parseCache?.labels && parseCache.age < PARSE_EVERY - 1) {
      labels = parseCache.labels;
      parseCache.age++;
    } else {
      labels = await parseFace(img, face.kps, id);
      if (parseCache) [parseCache.labels, parseCache.age] = [labels, 0];
    }
    tick("parse", tg);
    if (opts.sweat) result = transferSweat(result, crop, classMask(labels, [1, 10], size), size);
    const g = wantGlasses ? glassesMaskFrom(labels, size) : null;
    if (g) result = restoreGlasses(result, crop, g, size);
  }
  pasteBack(out, result, m, mask, size);
  tick("blend", tp);
}

const maskCache = new Map<number, Float32Array>();
function baseMask(size: number) {
  let m = maskCache.get(size);
  if (!m) maskCache.set(size, (m = faceMask(size, 0.3, 0)));
  return m;
}

const copyImg = (img: RGBImage): RGBImage => ({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });

async function swap(id: number, faceIdx: number[], opts: SwapOpts): Promise<RGBImage> {
  if (!scene) throw new Error("Primero elige la foto de la escena");
  const latents = await latentsFor(id, faceIdx.map((i) => scene!.faces[i]).filter(Boolean), opts);
  let src = scene.img, out = copyImg(scene.img);
  const steps = faceIdx.length * opts.boost * opts.boost;
  let done = 0;
  const user = opts.mix === null && opts.shape > 0 ? await selfShape(id) : null;
  for (const [n, sceneFace] of faceIdx.map((i) => scene!.faces[i]).filter(Boolean).entries()) {
    const label = `Intercambiando cara ${n + 1} de ${faceIdx.length}…`;
    post({ type: "progress", id, label, value: done / steps });
    let face = sceneFace;
    if (user) {
      const r = await reshape(out, face, user, opts.shape, id);
      if (r.delta) [src, out, face] = [r.img, copyImg(r.img), r.face];
    }
    await swapFace(src, out, face, latents[n], opts, id, () => post({ type: "progress", id, label, value: ++done / steps }));
  }
  return out;
}


// ---------------------------------------------------------------- bebé generado
/**
 * Modo bebé "desde cero" (como los "BabyGAN"):
 *  1. el codificador e4e convierte cada foto de cada padre en su latente W+ del
 *     generador StyleGAN2 (18 × 512: su "modelo" de cara); se promedian sus fotos;
 *  2. se fusionan los dos modelos (deslizador);
 *  3. se le da un poco de azar en las capas finas (pelo, ojos, tono: "hermanos");
 *  4. se fija la edad y el sexo con direcciones aprendidas offline;
 *  5. el generador crea la imagen del niño/a.
 * baby_latent.bin: avg[512] · edad[512] · sexo[512] · niño · hombre  (float32)
 * edad / sexo: direcciones unitarias (niño − adulto, hombre − mujer) en W; niño /
 * hombre: posición media de los niños y de los hombres a lo largo de cada una.
 */
let babyFit: { avg: Float32Array; age: Float32Array; sex: Float32Array; kid: number; male: number } | null = null;
async function getBabyFit() {
  if (!babyFit) {
    const b = await loadModel(BABY_FIT);
    const f = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    babyFit = { avg: f.subarray(0, 512), age: f.subarray(512, 1024), sex: f.subarray(1024, 1536), kid: f[1536], male: f[1537] };
  }
  return babyFit;
}
function gaussian(seed: number): Float32Array {
  let a = seed >>> 0 || 1;
  const rnd = () => ((a = (a * 1664525 + 1013904223) >>> 0) + 0.5) / 4294967296;
  const z = new Float32Array(512);
  for (let i = 0; i < 512; i += 2) {
    const r = Math.sqrt(-2 * Math.log(rnd())), t = 2 * Math.PI * rnd();
    z[i] = r * Math.cos(t);
    z[i + 1] = r * Math.sin(t);
  }
  return z;
}

/** Puntos de la alineación FFHQ (con la que se entrenaron StyleGAN y e4e), en [0, 1]. */
const FFHQ: Pt[] = [[0.3769, 0.4686], [0.6229, 0.4691], [0.5012, 0.6133], [0.3931, 0.7254], [0.6115, 0.7249]];
const latentCache = new Map<Group, { key: string; w: Float32Array }>();

/** "Modelo" de cara de una persona: media de los latentes W+ de sus fotos. */
async function groupLatent(group: "a" | "b", id: number): Promise<Float32Array> {
  const list = [...sources.entries()].filter(([, s]) => s.group === group).sort(([a], [b]) => (a < b ? -1 : 1));
  if (!list.length) throw new Error("Añade una foto con la cara visible de cada persona");
  const key = list.map(([k]) => k).join("|");
  const hit = latentCache.get(group);
  if (hit?.key === key) return hit.w;
  const enc = await session(ENC, id, "modelo de bebés");
  const sum = new Float32Array(18 * 512);
  for (const [n, [, { img, face }]] of list.entries()) {
    if (cancelled()) throw new Cancelled();
    post({ type: "progress", id, label: `Analizando la cara de la persona ${group === "a" ? 1 : 2}${list.length > 1 ? ` (${n + 1}/${list.length})` : ""}…`, value: -1 });
    await new Promise((r) => setTimeout(r));
    const crop = toCHW(warpCrop(img, similarity(face.kps, FFHQ.map(([x, y]) => [x * 256, y * 256] as Pt)), 256), 256, 0.5, 0.5);
    const r = await enc.run({ [enc.inputNames[0]]: new ort.Tensor("float32", crop, [1, 3, 256, 256]) });
    const w = r[enc.outputNames[0]].data as Float32Array;
    for (let i = 0; i < w.length; i++) sum[i] += w[i] / list.length;
  }
  latentCache.set(group, { key, w: sum });
  return sum;
}

export interface BabyGenOpts {
  mix: number;
  sex: "boy" | "girl";
  age: number;
  seed: number;
}
const BABY_RANDOM = 0.18; // azar en las capas finas: variedad entre "hermanos"
const BABY_RANDOM_FROM = 4; // las capas 0-3 (forma de la cara, pose) quedan como las de los padres

/** Crea la imagen del niño/a desde cero a partir de los dos padres. */
async function generateBaby(id: number, o: BabyGenOpts): Promise<RGBImage> {
  const fit = await getBabyFit();
  const wa = await groupLatent("a", id);
  const wb = await groupLatent("b", id);
  await sessions.get(ENC)?.release(); // libera memoria para el generador
  sessions.delete(ENC);
  post({ type: "progress", id, label: "Imaginando a su bebé…", value: -1 });
  const map = await session(GEN_MAP, id, "generador de caras");
  const zr = await map.run({ [map.inputNames[0]]: new ort.Tensor("float32", gaussian(o.seed), [1, 512]) });
  const wr = zr[map.outputNames[0]].data as Float32Array;
  const m = Math.min(1, Math.max(0, o.mix));
  const sexPos = (o.sex === "boy" ? 1 : -1) * Math.abs(fit.male);
  // Con el mismo empuje las niñas parecen más pequeñas que los niños: se compensa
  const ageK = o.age * (o.sex === "girl" ? 0.82 : 1);
  const wplus = new Float32Array(18 * 512);
  const x = new Float32Array(512);
  for (let l = 0; l < 18; l++) {
    for (let j = 0; j < 512; j++) {
      const k = l * 512 + j;
      x[j] = m * wa[k] + (1 - m) * wb[k] - fit.avg[j] + (l >= BABY_RANDOM_FROM ? BABY_RANDOM * (wr[j] - fit.avg[j]) : 0);
    }
    // edad y sexo: se quita lo que hubiera en esas direcciones y se pone el valor buscado
    const pa = dot(x, fit.age), ps = dot(x, fit.sex);
    for (let j = 0; j < 512; j++) wplus[l * 512 + j] = fit.avg[j] + x[j] + (ageK * fit.kid - pa) * fit.age[j] + (sexPos - ps) * fit.sex[j];
  }
  const syn = await session(GEN_SYN, id, "generador de caras");
  post({ type: "progress", id, label: "Imaginando a su bebé…", value: -1 });
  await new Promise((r) => setTimeout(r));
  if (cancelled()) throw new Cancelled();
  const r = await syn.run({ [syn.inputNames[0]]: new ort.Tensor("float32", wplus, [1, 18, 512]) });
  const t = r[syn.outputNames[0]];
  const [H, W] = [t.dims[2], t.dims[3]];
  const d = t.data as Float32Array;
  const img: RGBImage = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let p = 0; p < W * H; p++) {
    for (let c = 0; c < 3; c++) img.data[p * 4 + c] = (d[c * W * H + p] + 1) * 127.5;
    img.data[p * 4 + 3] = 255;
  }
  return img;
}

// ---------------------------------------------------------------- animaciones
let anim: { frames: RGBImage[]; delays: number[] } | null = null;

const iou = (a: Face["bbox"], b: Face["bbox"]) => {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = ix * iy;
  const area = (r: Face["bbox"]) => (r[2] - r[0]) * (r[3] - r[1]);
  return inter / (area(a) + area(b) - inter || 1);
};

/**
 * Seguimiento: en cada fotograma, cada cara elegida en el primero se asocia a la
 * detección que más se solapa con su última posición (o, si no se solapa, a la
 * más cercana dentro de un radio razonable). Si desaparece, ese fotograma se
 * deja como está y se sigue buscando en los siguientes.
 */
function track(prev: Face["bbox"][], faces: Face[]): (Face | null)[] {
  const used = new Set<number>();
  return prev.map((p) => {
    let best = -1, score = 0;
    faces.forEach((f, i) => {
      if (used.has(i)) return;
      let s = iou(p, f.bbox);
      if (s < 0.15) {
        const pw = p[2] - p[0];
        const d = Math.hypot((p[0] + p[2]) / 2 - (f.bbox[0] + f.bbox[2]) / 2, (p[1] + p[3]) / 2 - (f.bbox[1] + f.bbox[3]) / 2);
        s = d < pw * 0.6 ? 0.1 * (1 - d / (pw * 0.6)) : 0;
      }
      if (s > score) (score = s), (best = i);
    });
    if (best < 0) return null;
    used.add(best);
    return faces[best];
  });
}

const fmtTime = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : `${Math.round(s / 60)} min`);

const boxOf = (k: Pt[]): Face["bbox"] => {
  const xs = k.map((p) => p[0]), ys = k.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const w = (x1 - x0) * 0.9, h = (y1 - y0) * 0.9;
  return [x0 - w, y0 - h, x1 + w, y1 + h * 0.8];
};

/**
 * Posición (5 puntos) de cada cara elegida en cada fotograma, o null si no se
 * encuentra. Para no perder la cara:
 *   1. detección completa con umbral 0,3 y asociación a la última posición;
 *   2. si no aparece, se busca de nuevo con zoom alrededor de la última posición;
 *   3. si lleva perdida algún fotograma, se reidentifica por parecido (ArcFace) con la
 *      cara elegida en el primer fotograma: vuelve tras salir de plano o cruzarse;
 *   4. huecos de hasta 6 fotogramas entre dos detecciones se rellenan interpolando
 *      (y hasta 2 al final, manteniendo la última posición).
 */
async function locateFaces(id: number, frames: RGBImage[], start: Face[]): Promise<(Pt[] | null)[][]> {
  const n = frames.length;
  const tracks: (Pt[] | null)[][] = start.map((f) => [f.kps]);
  const boxes = start.map((f) => f.bbox);
  const refs = await Promise.all(start.map((f) => embedFace(frames[0], f.kps, id)));
  const lost = start.map(() => 0);
  let roi = 0, filled = 0, reid = 0;
  for (let t = 1; t < n; t++) {
    if (t % 4 === 1) {
      await new Promise((r) => setTimeout(r));
      if (cancelled()) throw new Cancelled();
      post({ type: "progress", id, label: "Buscando la cara en cada fotograma…", value: t / n });
    }
    if (sameImage(frames[t], frames[t - 1])) {
      tracks.forEach((tr) => tr.push(tr[t - 1]));
      continue;
    }
    const td = performance.now();
    const all = await detect(frames[t], id, 0.3);
    const found = track(boxes, all);
    for (const [k, f] of found.entries()) {
      let face = f;
      if (!face) {
        const b = boxes[k];
        const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
        const half = Math.max(b[2] - b[0], b[3] - b[1]) * 1.6;
        const W = frames[t].width, H = frames[t].height;
        const rect: [number, number, number, number] = [
          Math.max(0, Math.floor(cx - half)), Math.max(0, Math.floor(cy - half)),
          Math.min(W, Math.ceil(cx + half)), Math.min(H, Math.ceil(cy + half)),
        ];
        if (rect[2] - rect[0] > 8 && rect[3] - rect[1] > 8) {
          face = track([b], await detect(frames[t], id, 0.3, rect))[0];
          if (face) roi++;
        }
      }
      if (!face) {
        // reidentificación: la cara más parecida a la elegida, entre las que no son de otra pista
        let best: Face | null = null, bestSim = 0.4;
        for (const cand of all) {
          if (cand.score < 0.5 || found.includes(cand)) continue;
          const sim = dot(await embedFace(frames[t], cand.kps, id), refs[k]);
          if (sim > bestSim) (bestSim = sim), (best = cand);
        }
        if (best) {
          face = best;
          reid++;
        }
      }
      if (face) {
        boxes[k] = face.bbox;
        lost[k] = 0;
      } else lost[k]++;
      tracks[k].push(face ? face.kps : null);
    }
    tick("detect", td);
  }
  for (const tr of tracks) {
    for (let t = 1; t < n; t++) {
      if (tr[t]) continue;
      let a = t - 1;
      while (a >= 0 && !tr[a]) a--;
      let b = t + 1;
      while (b < n && !tr[b]) b++;
      if (a >= 0 && b < n && b - a <= 7) {
        const w = (t - a) / (b - a);
        tr[t] = tr[a]!.map((p, j) => [p[0] * (1 - w) + tr[b]![j][0] * w, p[1] * (1 - w) + tr[b]![j][1] * w] as Pt);
        filled++;
      } else if (a >= 0 && b >= n && t - a <= 2) {
        tr[t] = tr[a];
        filled++;
      }
    }
  }
  stats.roi = roi;
  stats.filled = filled;
  stats.reid = reid;
  return tracks;
}

const sameImage = (a: RGBImage, b: RGBImage) => {
  if (a.width !== b.width || a.height !== b.height) return false;
  const x = new Uint32Array(a.data.buffer, a.data.byteOffset, a.data.length / 4);
  const y = new Uint32Array(b.data.buffer, b.data.byteOffset, b.data.length / 4);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
};

async function swapAnimation(id: number, faceIdx: number[], opts: SwapOpts, format: "gif" | "webp", step: number) {
  if (!anim || !scene) throw new Error("Primero elige la animación");
  const latents = await latentsFor(id, faceIdx.map((i) => scene!.faces[i]), opts);
  // "Fluidez": con step = 2 se procesa un fotograma de cada dos y cada uno dura lo que los dos.
  const idx: number[] = [];
  for (let i = 0; i < anim.frames.length; i += step) idx.push(i);
  const frames = idx.map((i) => anim!.frames[i]);
  const delays = idx.map((i, k) => {
    let d = 0;
    for (let j = i; j < (k + 1 < idx.length ? idx[k + 1] : anim!.frames.length); j++) d += anim!.delays[j];
    return d;
  });
  const n = frames.length;
  let reused = 0;
  const out: RGBImage[] = [];
  for (const k of Object.keys(stats)) delete stats[k];
  const t0 = performance.now();

  // ---- 1ª pasada: localizar cada cara elegida en todos los fotogramas
  const kps = await locateFaces(id, frames, faceIdx.map((i) => scene!.faces[i]));
  await session(SWAP, id, "modelo de intercambio"); // sustituye al de identidad en memoria
  // ¿Lleva lentes cada cara elegida? Se mira solo en el primer fotograma, para no
  // pagar la segmentación en cada fotograma de quien no los lleva.
  const hasGlasses: boolean[] = [];
  for (const tr of kps) hasGlasses.push(opts.glasses && !!tr[0] && !!(await glassesMask(frames[0], tr[0], 128, id)));
  const user = opts.mix === null && opts.shape > 0 ? await selfShape(id) : null;
  const deltas: (Shape | null)[] = kps.map(() => null);
  const parses = kps.map(() => ({ labels: null as Uint8Array | null, age: 0 }));
  const tDetect = performance.now();

  // ---- 2ª pasada: intercambiar
  for (let t = 0; t < n; t++) {
    await new Promise((r) => setTimeout(r)); // deja pasar mensajes (p. ej. cancelar sin SharedArrayBuffer)
    if (cancelled()) throw new Cancelled();
    const elapsed = (performance.now() - tDetect) / 1000;
    const eta = t > 0 ? ` · quedan ~${fmtTime((elapsed / t) * (n - t))}` : "";
    post({ type: "progress", id, label: `Fotograma ${t + 1} de ${n}${eta}`, value: t / n });
    const frame = frames[t];
    // Fotograma idéntico al anterior (muy habitual en GIFs): se reutiliza el resultado.
    if (t > 0 && sameImage(frame, frames[t - 1])) {
      out.push(out[t - 1]);
      reused++;
      continue;
    }
    let src = frame, res = copyImg(frame);
    for (const [ti, tr] of kps.entries()) {
      const k = tr[t];
      if (!k) continue;
      let face: Face = { bbox: boxOf(k), score: 1, kps: k, glasses: hasGlasses[ti] };
      if (user) {
        const r = await reshape(res, face, user, opts.shape, id, deltas[ti]);
        deltas[ti] = r.delta;
        if (r.delta) [src, res, face] = [r.img, copyImg(r.img), r.face];
      }
      await swapFace(src, res, face, latents[ti], opts, id, undefined, parses[ti]);
    }
    out.push(res);
  }
  stats.missing = kps.flat().filter((k) => !k).length;
  const ms = performance.now() - t0;
  const useWebp = format === "webp" && (await canEncodeWebp());
  const label = `Creando ${useWebp ? "WebP" : "GIF"}…`;
  const onFrame = (i: number) => post({ type: "progress", id, label, value: (i + 1) / n });
  const bytes = useWebp ? await encodeWebp(out, delays, onFrame) : await encodeGif(out, delays, onFrame);
  const te = performance.now() - t0 - ms;
  console.info("[mueca] tiempos (ms)", JSON.stringify({ backends: Object.fromEntries(backends), frames: n, reused, ...Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, Math.round(v)])), encode: Math.round(te), total: Math.round(ms) }));
  return { bytes, mime: useWebp ? "image/webp" : "image/gif", ms, frames: n };
}

// ---------------------------------------------------------------- mensajes
self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  const id = req.id;
  if (req.type === "cancel") {
    cancelMsg = true;
    return;
  }
  if (req.type === "init") {
    cancelFlag = req.cancelFlag;
    gpuVerified = req.gpuVerified;
    return;
  }
  try {
    await ortReady;
    switch (req.type) {
      case "status": {
        await getManifest();
        const missing = (await Promise.all(HEAVY.map(async (n) => ((await isCached(n)) ? null : n)))).filter((n): n is string => !!n);
        post({
          type: "result",
          id,
          data: {
            cached: !missing.length,
            persistent,
            size: await modelSize(missing.length ? missing : HEAVY),
            partial: missing.length > 0 && missing.length < HEAVY.length,
            threads: ort.env.wasm.numThreads as number,
            babyMissing: await modelSize((await Promise.all(BABY_MODELS.map(async (n) => ((await isCached(n)) ? null : n)))).filter((n): n is string => !!n)),
            gpu,
          },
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
        await pruneCache();
        post({ type: "result", id, data: null });
        break;
      }
      case "source": {
        const faces = await detect(req.image, id);
        const face = largest(faces);
        if (face) sources.set(req.key, { img: req.image, face, group: req.group });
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
        anim = null;
        const data: SceneFace[] = faces.map((f) => ({ bbox: f.bbox, score: f.score }));
        post({ type: "result", id, data });
        break;
      }
      case "babyGen": {
        resetCancel();
        const t0 = performance.now();
        const img = await generateBaby(id, req);
        post({ type: "result", id, data: { width: img.width, height: img.height, data: img.data, ms: performance.now() - t0 } }, [img.data.buffer]);
        break;
      }
      case "animScene": {
        const faces = await detect(req.frames[0], id);
        scene = { img: req.frames[0], faces };
        anim = { frames: req.frames, delays: req.delays };
        const data: SceneFace[] = faces.map((f) => ({ bbox: f.bbox, score: f.score }));
        post({ type: "result", id, data });
        break;
      }
      case "swapAnim": {
        resetCancel();
        const r = await swapAnimation(id, req.faces, req, req.format, req.step);
        post({ type: "result", id, data: r }, [r.bytes.buffer]);
        break;
      }
      case "swap": {
        resetCancel();
        const t0 = performance.now();
        const img = await swap(id, req.faces, req);
        post({ type: "result", id, data: { width: img.width, height: img.height, data: img.data, ms: performance.now() - t0 } }, [img.data.buffer]);
        break;
      }
    }
  } catch (e) {
    resetCancel();
    post({ type: "error", id, message: e instanceof Error ? e.message : String(e) });
  }
};
