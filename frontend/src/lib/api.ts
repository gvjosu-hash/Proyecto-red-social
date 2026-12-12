/** Cliente tipado de la API REST del backend. */

import type { Health, Job, JobCreate, SourceIdentity, TargetMedia, Template } from "./types";

const BUILD_API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(/\/$/, "");
const STORAGE_KEY = "faceswap.apiUrl";

/**
 * URL del backend: la que el usuario haya guardado en este navegador (útil en
 * el móvil o con un túnel) o, si no, la de NEXT_PUBLIC_API_URL al compilar.
 */
export let API_URL = BUILD_API_URL;
if (typeof window !== "undefined") {
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved) API_URL = saved;
}

export function setApiUrl(url: string | null) {
  const clean = url?.trim().replace(/\/$/, "") ?? "";
  if (clean) window.localStorage.setItem(STORAGE_KEY, clean);
  else window.localStorage.removeItem(STORAGE_KEY);
  API_URL = clean || BUILD_API_URL;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/** Las URLs de ficheros llegan relativas (/files/...) si el backend no tiene PUBLIC_BASE_URL. */
export function abs(url: string | null | undefined): string {
  if (!url) return "";
  return /^https?:\/\//.test(url) ? url : `${API_URL}${url}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, init);
  } catch {
    throw new ApiError("No se puede conectar con el servidor. ¿Está el backend en marcha?", 0);
  }
  if (!res.ok) {
    let detail = `Error ${res.status}`;
    try {
      const body = await res.json();
      if (typeof body.detail === "string") detail = body.detail;
      else if (Array.isArray(body.detail)) detail = body.detail.map((d: { msg: string }) => d.msg).join(" · ");
    } catch {
      /* respuesta sin JSON */
    }
    throw new ApiError(detail, res.status);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  health: () => request<Health>("/api/health"),

  uploadTarget: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<TargetMedia>("/api/targets", { method: "POST", body: fd });
  },
  targetFromTemplate: (name: string) => request<TargetMedia>("/api/targets/from-template", json({ name })),
  targets: () => request<TargetMedia[]>("/api/targets?limit=24"),
  templates: () => request<Template[]>("/api/templates"),
  deleteTarget: (id: string) => request<void>(`/api/targets/${id}`, { method: "DELETE" }),

  createSource: (files: File[], name: string) => {
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    fd.append("name", name);
    return request<SourceIdentity>("/api/sources", { method: "POST", body: fd });
  },
  sources: () => request<SourceIdentity[]>("/api/sources"),
  deleteSource: (id: string) => request<void>(`/api/sources/${id}`, { method: "DELETE" }),

  createJob: (body: JobCreate) => request<Job>("/api/jobs", json(body)),
  job: (id: string) => request<Job>(`/api/jobs/${id}`),
  jobs: () => request<Job[]>("/api/jobs?limit=24"),
  deleteJob: (id: string) => request<void>(`/api/jobs/${id}`, { method: "DELETE" }),
};

/** Descarga un fichero de otro origen (el atributo download no funciona cross-origin). */
export async function downloadFile(url: string, filename: string) {
  const res = await fetch(abs(url));
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
