// Descarga de modelos desde el mismo dominio (en trozos), con progreso y
// caché persistente (Cache API): se descargan una sola vez por dispositivo.

export interface ModelEntry {
  file: string;
  size: number;
  parts: string[];
}
export type Manifest = Record<string, ModelEntry>;

const CACHE = "faceswap-models-v1";
const BASE = "/models/";
let manifest: Manifest | null = null;
/**
 * App de Android: los modelos van dentro del APK y se leen directamente de ahí
 * (sin descarga y sin copiarlos a la caché, que duplicaría ~700 MB).
 */
const BUNDLED = import.meta.env.VITE_BUNDLED === "1";
// Si el navegador no deja guardar (modo incógnito, poco espacio), se guardan en memoria mientras la página siga abierta.
const memory = new Map<string, Uint8Array>();
export let persistent = true;

export async function getManifest(): Promise<Manifest> {
  if (!manifest) {
    const r = await fetch(BASE + "models.json", { cache: "no-cache" });
    if (!r.ok) throw new Error("No se encontró models/models.json (¿se ejecutó scripts/fetch-models.sh?)");
    manifest = (await r.json()) as Manifest;
  }
  return manifest;
}

async function openCache(): Promise<Cache | null> {
  try {
    return "caches" in self ? await caches.open(CACHE) : null;
  } catch {
    return null;
  }
}

const key = (e: ModelEntry) => `${BASE}${e.file}?v=${e.size}`;

export async function isCached(name: string): Promise<boolean> {
  const m = await getManifest();
  const e = m[name];
  if (!e) return false;
  if (BUNDLED || memory.has(name)) return true;
  const c = await openCache();
  return !!c && !!(await c.match(key(e)));
}

export async function modelSize(names: string[]): Promise<number> {
  const m = await getManifest();
  return names.reduce((s, n) => s + (m[n]?.size ?? 0), 0);
}

/** Devuelve los bytes del modelo; `onBytes(n)` recibe los bytes nuevos descargados. */
export async function loadModel(name: string, onBytes?: (n: number) => void): Promise<Uint8Array> {
  const m = await getManifest();
  const e = m[name];
  if (!e) throw new Error(`Modelo desconocido: ${name}`);
  const mem = memory.get(name);
  if (mem) return mem;
  const c = BUNDLED ? null : await openCache();
  const k = key(e);
  if (c) {
    const hit = await c.match(k);
    if (hit) return new Uint8Array(await hit.arrayBuffer());
  }
  const buf = new Uint8Array(e.size);
  let off = 0;
  for (const part of e.parts) {
    const r = await fetch(BASE + part);
    if (!r.ok || !r.body) throw new Error(`Error descargando ${part} (${r.status})`);
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (off + value.length > buf.length) throw new Error(`Tamaño inesperado en ${name}`);
      buf.set(value, off);
      off += value.length;
      onBytes?.(value.length);
    }
  }
  if (off !== e.size) throw new Error(`Descarga incompleta de ${name}`);
  if (BUNDLED) return buf;
  let saved = false;
  if (c) {
    try {
      await c.put(k, new Response(buf, { headers: { "Content-Type": "application/octet-stream" } }));
      saved = !!(await c.match(k));
    } catch {
      /* sin espacio */
    }
  }
  if (!saved) {
    persistent = false;
    memory.set(name, buf);
  }
  return buf;
}

export async function clearCache() {
  if ("caches" in self) await caches.delete(CACHE);
}

/** Borra de la caché los modelos que ya no están en el manifiesto (versiones antiguas). */
export async function pruneCache() {
  if (BUNDLED) return;
  const m = await getManifest();
  const c = await openCache();
  if (!c) return;
  const valid = new Set(Object.values(m).map((e) => new URL(key(e), self.location.origin).href));
  for (const req of await c.keys()) if (!valid.has(req.url)) await c.delete(req);
}
