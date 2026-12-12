"use client";

import { AlertTriangle, Clock, Loader2, X } from "lucide-react";
import { abs } from "@/lib/api";
import { useStudio } from "@/lib/store";
import { cn, timeAgo } from "@/lib/utils";

/** Generaciones recientes (abajo del viewport). */
export function HistoryStrip() {
  const { history, job, openJob, removeJob } = useStudio();
  if (!history.length) return null;
  return (
    <div className="border-t border-white/[0.06] px-4 py-2.5">
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        <Clock className="size-3.5" /> Historial
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {history.map((j) => (
          <div key={j.id} className="group relative shrink-0">
            <button
              onClick={() => openJob(j)}
              className={cn(
                "relative block size-16 overflow-hidden rounded-lg bg-white/[0.04] ring-1 ring-white/10 transition hover:ring-violet-400/60",
                job?.id === j.id && "ring-2 ring-violet-400",
              )}
              title={`${j.quality} · ${timeAgo(j.created_at)}${j.duration_ms ? ` · ${(j.duration_ms / 1000).toFixed(1)} s` : ""}`}
            >
              {j.status === "done" && j.preview_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={abs(j.preview_url)} alt="" className="size-full object-cover" />
              ) : j.status === "error" ? (
                <AlertTriangle className="m-auto size-5 text-amber-400" />
              ) : (
                <Loader2 className="m-auto size-5 animate-spin text-violet-300" />
              )}
              <span className="absolute bottom-0 inset-x-0 bg-black/60 text-center text-[9px] uppercase">{j.quality}</span>
            </button>
            <button
              onClick={() => removeJob(j.id)}
              className="absolute -top-1 -right-1 hidden size-4 items-center justify-center rounded-full bg-zinc-800 ring-1 ring-white/20 group-hover:flex"
              title="Eliminar"
            >
              <X className="size-2.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
