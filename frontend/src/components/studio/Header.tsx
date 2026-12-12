"use client";

import { Cpu, ScanFace, Zap } from "lucide-react";
import { useStudio } from "@/lib/store";
import { Badge } from "@/components/ui/badge";

export function Header() {
  const { health, backendDown } = useStudio();
  const missing = health?.models.filter((m) => !m.available && ["buffalo_l", "inswapper_128"].includes(m.name)) ?? [];
  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] px-4">
      <div className="flex items-center gap-2.5">
        <div className="flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-500 shadow-lg shadow-violet-500/30">
          <ScanFace className="size-4.5 text-white" />
        </div>
        <div className="leading-tight">
          <h1 className="text-sm font-semibold tracking-tight">FaceSwap Studio</h1>
          <p className="hidden text-[11px] text-muted-foreground sm:block">InsightFace · inswapper · GFPGAN</p>
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        {backendDown ? (
          <Badge tone="warn">Backend desconectado</Badge>
        ) : health ? (
          <>
            {missing.length > 0 && <Badge tone="warn" title="Se descargarán al primer uso">Modelos pendientes</Badge>}
            <Badge tone={health.device === "cuda" ? "good" : "default"}>
              {health.device === "cuda" ? <Zap className="size-3" /> : <Cpu className="size-3" />}
              {health.device === "cuda" ? "GPU" : "CPU"}
            </Badge>
            <Badge className="hidden sm:inline-flex">cola: {health.queue_mode}</Badge>
          </>
        ) : null}
      </div>
    </header>
  );
}
