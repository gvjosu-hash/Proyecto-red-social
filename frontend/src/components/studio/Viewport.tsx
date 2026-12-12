"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Download, Eye, Loader2, ScanFace, SplitSquareHorizontal, Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import { abs, downloadFile } from "@/lib/api";
import { useStudio, type ViewMode } from "@/lib/store";
import { cn, faceColor } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { BackendSetup } from "./BackendSetup";

/** Panel central: target con las caras detectadas, resultado y comparación antes/después. */
export function Viewport() {
  const { target, job, view, setView, selectedFace, selectFace, pairs, sources, backendDown } = useStudio();
  const done = job?.status === "done" && job.target_id === target?.id;
  const running = job && (job.status === "queued" || job.status === "running");
  const showResult = done && view !== "original";

  if (backendDown) return <BackendSetup />;
  if (!target) return <EmptyState />;

  const resultIsVideo = done && job!.kind === "video";
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-2.5">
        <div className="min-w-0 text-sm">
          <span className="truncate font-medium">{target.name}</span>
          <span className="ml-2 text-xs text-muted-foreground">
            {target.width}×{target.height} · {target.faces.length} cara{target.faces.length === 1 ? "" : "s"}
            {target.kind === "video" && target.duration ? ` · ${target.duration.toFixed(1)} s` : ""}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {done && (
            <div className="flex rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-inset ring-white/10">
              {(
                [
                  ["original", "Original", Eye],
                  ["result", "Resultado", Sparkles],
                  ...(resultIsVideo ? [] : [["compare", "Comparar", SplitSquareHorizontal]]),
                ] as [ViewMode, string, typeof Eye][]
              ).map(([v, label, Icon]) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition",
                    view === v ? "bg-white/10 text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </div>
          )}
          {done && job!.result_url && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => downloadFile(job!.result_url!, `faceswap-${job!.id.slice(0, 8)}.${resultIsVideo ? "mp4" : "png"}`)}
            >
              <Download /> Descargar
            </Button>
          )}
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[radial-gradient(circle_at_center,rgba(139,92,246,0.07),transparent_70%)] p-4">
        <div className="relative max-h-full" style={{ aspectRatio: `${target.width} / ${target.height}`, width: `min(100%, calc((100vh - 13rem) * ${target.width / target.height}))` }}>
          {view === "compare" && done && !resultIsVideo ? (
            <Compare before={abs(target.preview_url)} after={abs(job!.preview_url ?? job!.result_url)} />
          ) : showResult && resultIsVideo ? (
            <video src={abs(job!.result_url)} controls autoPlay loop className="size-full rounded-lg object-contain shadow-2xl" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={showResult ? abs(job!.preview_url ?? job!.result_url) : abs(target.preview_url)}
              alt="viewport"
              className="size-full rounded-lg object-contain shadow-2xl shadow-black/50"
              draggable={false}
            />
          )}

          {!showResult &&
            target.faces.map((f) => {
              const [x1, y1, x2, y2] = f.bbox;
              const src = sources.find((s) => s.id === pairs[f.id]);
              const color = faceColor(f.id);
              const sel = selectedFace === f.id;
              return (
                <motion.button
                  key={f.id}
                  initial={{ opacity: 0, scale: 1.08 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: f.id * 0.06 }}
                  onClick={() => selectFace(f.id)}
                  className="absolute rounded-md"
                  style={{
                    left: `${(x1 / target.width) * 100}%`,
                    top: `${(y1 / target.height) * 100}%`,
                    width: `${((x2 - x1) / target.width) * 100}%`,
                    height: `${((y2 - y1) / target.height) * 100}%`,
                    boxShadow: `0 0 0 ${sel ? 2 : 1.5}px ${color}${sel ? "" : "cc"}, 0 0 24px ${color}44`,
                  }}
                  aria-label={`Cara ${f.id + 1}`}
                >
                  <span className="absolute -top-6 left-0 flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-black" style={{ background: color }}>
                    {f.id + 1}
                    {src && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={abs(src.thumb_url)} alt="" className="size-3.5 rounded-full object-cover ring-1 ring-black/30" />
                    )}
                  </span>
                </motion.button>
              );
            })}

          <AnimatePresence>
            {running && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-lg bg-black/55 backdrop-blur-[2px]"
              >
                <div className="scan-line pointer-events-none absolute inset-x-0 h-24 bg-gradient-to-b from-transparent via-violet-400/20 to-transparent" />
                <Loader2 className="size-7 animate-spin text-violet-300" />
                <p className="text-sm font-medium">{job!.stage || "Procesando…"}</p>
                <Progress value={job!.progress} className="w-48" />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function Compare({ before, after }: { before: string; after: string }) {
  const [pos, setPos] = useState(50);
  const ref = useRef<HTMLDivElement>(null);
  const move = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos(Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100)));
  };
  return (
    <div
      ref={ref}
      className="relative size-full cursor-ew-resize select-none overflow-hidden rounded-lg shadow-2xl"
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        move(e.clientX);
      }}
      onPointerMove={(e) => e.buttons && move(e.clientX)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={after} alt="después" className="absolute inset-0 size-full object-contain" draggable={false} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={before} alt="antes" className="absolute inset-0 size-full object-contain" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }} draggable={false} />
      <div className="absolute inset-y-0 w-0.5 bg-white/90 shadow-[0_0_12px_rgba(0,0,0,0.6)]" style={{ left: `${pos}%` }}>
        <span className="absolute top-1/2 left-1/2 flex size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-black shadow-lg">
          <SplitSquareHorizontal className="size-4" />
        </span>
      </div>
      <span className="absolute top-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px]">Antes</span>
      <span className="absolute top-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px]">Después</span>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 p-8 text-center">
      <motion.div
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="flex size-20 items-center justify-center rounded-3xl bg-gradient-to-br from-violet-500/20 to-fuchsia-500/10 ring-1 ring-violet-400/20"
      >
        <ScanFace className="size-9 text-violet-300" />
      </motion.div>
      <div className="max-w-sm space-y-2">
        <h2 className="text-xl font-semibold tracking-tight">Empieza con un target</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Sube una imagen (o un vídeo corto) en el panel izquierdo. Detectaremos las caras automáticamente para que asignes a cada una la cara fuente que quieras.
        </p>
      </div>
      <ol className="grid w-full max-w-md gap-2 text-left text-xs text-muted-foreground sm:grid-cols-3">
        {["Sube el target", "Añade caras fuente y asígnalas", "Elige calidad y genera"].map((s, i) => (
          <li key={s} className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.06]">
            <span className="mb-1 block text-[11px] font-semibold text-violet-300">Paso {i + 1}</span>
            {s}
          </li>
        ))}
      </ol>
    </div>
  );
}
