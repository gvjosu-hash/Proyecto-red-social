/**
 * Estado del estudio (Zustand). Las acciones hablan con la API y mantienen el
 * estado coherente: al subir un target se limpian los pares; al crear una
 * identidad se asigna sola si hay una cara sin asignar; los trabajos se
 * siguen por polling hasta terminar.
 */

import { create } from "zustand";
import { api } from "./api";
import type { Health, Job, Quality, SourceIdentity, SwapOptions, TargetMedia, Template } from "./types";

export type ViewMode = "result" | "original" | "compare";

interface StudioState {
  health: Health | null;
  backendDown: boolean;
  target: TargetMedia | null;
  recentTargets: TargetMedia[];
  templates: Template[];
  sources: SourceIdentity[];
  /** cara del target → identidad fuente */
  pairs: Record<number, string>;
  selectedFace: number | null;
  quality: Quality;
  options: SwapOptions;
  consent: boolean;
  job: Job | null;
  history: Job[];
  view: ViewMode;
  busy: { target: boolean; source: boolean; generate: boolean };
  error: string | null;

  init: () => Promise<void>;
  setError: (e: string | null) => void;
  uploadTarget: (file: File) => Promise<void>;
  applyTemplate: (name: string) => Promise<void>;
  selectTarget: (t: TargetMedia) => void;
  addSource: (files: File[], name: string) => Promise<void>;
  removeSource: (id: string) => Promise<void>;
  assign: (faceId: number, sourceId: string | null) => void;
  assignAll: (sourceId: string) => void;
  selectFace: (id: number | null) => void;
  setQuality: (q: Quality) => void;
  setOptions: (o: Partial<SwapOptions>) => void;
  setConsent: (v: boolean) => void;
  setView: (v: ViewMode) => void;
  generate: () => Promise<void>;
  openJob: (j: Job) => void;
  removeJob: (id: string) => Promise<void>;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
let pollTimer: ReturnType<typeof setTimeout> | null = null;

export const useStudio = create<StudioState>((set, get) => ({
  health: null,
  backendDown: false,
  target: null,
  recentTargets: [],
  templates: [],
  sources: [],
  pairs: {},
  selectedFace: null,
  quality: "balanced",
  options: {},
  consent: false,
  job: null,
  history: [],
  view: "result",
  busy: { target: false, source: false, generate: false },
  error: null,

  init: async () => {
    try {
      const [health, sources, recentTargets, templates, history] = await Promise.all([
        api.health(),
        api.sources(),
        api.targets(),
        api.templates(),
        api.jobs(),
      ]);
      set({ health, sources, recentTargets, templates, history, backendDown: false });
      // si hay un trabajo a medias (p. ej. recarga de página), seguirlo
      const running = history.find((j) => j.status === "queued" || j.status === "running");
      if (running) pollJob(running.id, set, get);
    } catch (e) {
      set({ backendDown: true, error: message(e) });
    }
  },

  setError: (error) => set({ error }),

  uploadTarget: async (file) => {
    set((s) => ({ busy: { ...s.busy, target: true }, error: null }));
    try {
      const t = await api.uploadTarget(file);
      get().selectTarget(t);
      set((s) => ({ recentTargets: [t, ...s.recentTargets.filter((x) => x.id !== t.id)] }));
      if (!t.faces.length) set({ error: "No se detectó ninguna cara en este archivo." });
    } catch (e) {
      set({ error: message(e) });
    } finally {
      set((s) => ({ busy: { ...s.busy, target: false } }));
    }
  },

  applyTemplate: async (name) => {
    set((s) => ({ busy: { ...s.busy, target: true }, error: null }));
    try {
      const t = await api.targetFromTemplate(name);
      get().selectTarget(t);
      set((s) => ({ recentTargets: [t, ...s.recentTargets] }));
    } catch (e) {
      set({ error: message(e) });
    } finally {
      set((s) => ({ busy: { ...s.busy, target: false } }));
    }
  },

  selectTarget: (t) => {
    const sources = get().sources;
    // con una sola cara y una sola identidad, el mapeo es obvio
    const pairs: Record<number, string> = t.faces.length === 1 && sources.length >= 1 ? { 0: sources[0].id } : {};
    set({ target: t, pairs, selectedFace: t.faces.length ? 0 : null, job: null, view: "original" });
  },

  addSource: async (files, name) => {
    set((s) => ({ busy: { ...s.busy, source: true }, error: null }));
    try {
      const src = await api.createSource(files, name);
      set((s) => {
        const pairs = { ...s.pairs };
        const faces = s.target?.faces ?? [];
        // asignar a la cara seleccionada, o a la primera libre
        const free = s.selectedFace != null && !pairs[s.selectedFace] ? s.selectedFace : faces.find((f) => !pairs[f.id])?.id;
        if (free != null) pairs[free] = src.id;
        return { sources: [src, ...s.sources], pairs };
      });
    } catch (e) {
      set({ error: message(e) });
    } finally {
      set((s) => ({ busy: { ...s.busy, source: false } }));
    }
  },

  removeSource: async (id) => {
    try {
      await api.deleteSource(id);
    } catch {
      /* ya no existía */
    }
    set((s) => ({
      sources: s.sources.filter((x) => x.id !== id),
      pairs: Object.fromEntries(Object.entries(s.pairs).filter(([, v]) => v !== id)),
    }));
  },

  assign: (faceId, sourceId) =>
    set((s) => {
      const pairs = { ...s.pairs };
      if (sourceId) pairs[faceId] = sourceId;
      else delete pairs[faceId];
      return { pairs };
    }),

  assignAll: (sourceId) =>
    set((s) => ({ pairs: Object.fromEntries((s.target?.faces ?? []).map((f) => [f.id, sourceId])) })),

  selectFace: (selectedFace) => set({ selectedFace }),
  setQuality: (quality) => set({ quality }),
  setOptions: (o) => set((s) => ({ options: { ...s.options, ...o } })),
  setConsent: (consent) => set({ consent }),
  setView: (view) => set({ view }),

  generate: async () => {
    const { target, pairs, quality, options, consent } = get();
    if (!target) return;
    const list = Object.entries(pairs).map(([k, v]) => ({ target_face_id: Number(k), source_id: v }));
    if (!list.length) {
      set({ error: "Asigna al menos una cara fuente." });
      return;
    }
    set((s) => ({ busy: { ...s.busy, generate: true }, error: null }));
    try {
      const job = await api.createJob({ target_id: target.id, pairs: list, quality, options, consent });
      set((s) => ({ job, history: [job, ...s.history], view: "result" }));
      pollJob(job.id, set, get);
    } catch (e) {
      set((s) => ({ error: message(e), busy: { ...s.busy, generate: false } }));
    }
  },

  openJob: (j) => {
    const t = get().recentTargets.find((x) => x.id === j.target_id);
    set({ job: j, view: j.status === "done" ? "result" : get().view, ...(t ? { target: t } : {}) });
  },

  removeJob: async (id) => {
    try {
      await api.deleteJob(id);
    } catch {
      /* ya no existía */
    }
    set((s) => ({ history: s.history.filter((j) => j.id !== id), job: s.job?.id === id ? null : s.job }));
  },
}));

type Set = (fn: Partial<StudioState> | ((s: StudioState) => Partial<StudioState>)) => void;

function pollJob(id: string, set: Set, get: () => StudioState) {
  if (pollTimer) clearTimeout(pollTimer);
  set((s) => ({ busy: { ...s.busy, generate: true } }));
  const tick = async () => {
    try {
      const j = await api.job(id);
      set((s) => ({
        history: s.history.some((h) => h.id === j.id) ? s.history.map((h) => (h.id === j.id ? j : h)) : [j, ...s.history],
        job: s.job == null || s.job.id === j.id ? j : s.job,
      }));
      if (j.status === "done" || j.status === "error") {
        set((s) => ({ busy: { ...s.busy, generate: false }, ...(j.status === "error" ? { error: j.error } : {}) }));
        if (j.status === "done" && get().job?.id === j.id) set({ view: "result" });
        return;
      }
    } catch {
      /* fallo puntual de red: reintentar */
    }
    pollTimer = setTimeout(tick, 700);
  };
  tick();
}
