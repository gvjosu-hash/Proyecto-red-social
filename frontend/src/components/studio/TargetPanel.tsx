"use client";

import { motion } from "framer-motion";
import { Film, ImageIcon, LayoutTemplate, History } from "lucide-react";
import { abs } from "@/lib/api";
import { useStudio } from "@/lib/store";
import { cn } from "@/lib/utils";
import { PanelSection } from "@/components/ui/panel";
import { Dropzone } from "./Dropzone";

/** Panel izquierdo: subir target, plantillas y targets recientes. */
export function TargetPanel() {
  const { target, recentTargets, templates, busy, uploadTarget, applyTemplate, selectTarget, health } = useStudio();
  const maxSec = health?.limits.max_video_seconds ?? 15;
  return (
    <div className="flex flex-col">
      <PanelSection title="Target" icon={<ImageIcon />}>
        <Dropzone
          onFiles={(f) => uploadTarget(f[0])}
          accept={{ "image/*": [".jpg", ".jpeg", ".png", ".webp"], "video/*": [".mp4", ".mov", ".webm"] }}
          busy={busy.target}
          title="Imagen o vídeo objetivo"
          hint={`Arrastra o toca · JPG, PNG, WEBP · vídeo ≤ ${maxSec} s (beta)`}
        />
      </PanelSection>

      {templates.length > 0 && (
        <PanelSection title="Plantillas" icon={<LayoutTemplate />}>
          <div className="grid grid-cols-3 gap-2">
            {templates.map((t) => (
              <button
                key={t.name}
                onClick={() => applyTemplate(t.name)}
                className="aspect-square overflow-hidden rounded-lg ring-1 ring-white/10 transition hover:ring-violet-400/60"
                title={t.name}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={abs(t.url)} alt={t.name} className="size-full object-cover" />
              </button>
            ))}
          </div>
        </PanelSection>
      )}

      <PanelSection title="Recientes" icon={<History />}>
        {recentTargets.length === 0 ? (
          <p className="text-xs text-muted-foreground">Tus targets aparecerán aquí (se borran tras 24 h).</p>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {recentTargets.map((t, i) => (
              <motion.button
                key={t.id}
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: Math.min(i, 8) * 0.03 }}
                onClick={() => selectTarget(t)}
                className={cn(
                  "group relative aspect-square overflow-hidden rounded-lg ring-1 ring-white/10 transition hover:ring-violet-400/60",
                  target?.id === t.id && "ring-2 ring-violet-400",
                )}
                title={`${t.name} · ${t.faces.length} cara(s)`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={abs(t.preview_url)} alt={t.name} className="size-full object-cover" />
                <span className="absolute bottom-1 right-1 flex items-center gap-0.5 rounded bg-black/70 px-1 text-[10px] text-white">
                  {t.kind === "video" && <Film className="size-2.5" />}
                  {t.faces.length}
                </span>
              </motion.button>
            ))}
          </div>
        )}
      </PanelSection>
    </div>
  );
}
