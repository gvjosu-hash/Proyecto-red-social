"use client";

import { ChevronDown, Gauge, Rocket, Scale, Settings2, Sparkles } from "lucide-react";
import { useState } from "react";
import { useStudio } from "@/lib/store";
import type { EnhancerName, Quality } from "@/lib/types";
import { cn } from "@/lib/utils";
import { PanelSection } from "@/components/ui/panel";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";

const PRESETS: { id: Quality; label: string; desc: string; icon: typeof Rocket }[] = [
  { id: "fast", label: "Fast", desc: "128 px · sin restauración", icon: Rocket },
  { id: "balanced", label: "Balanced", desc: "256 px · GFPGAN 60 %", icon: Scale },
  { id: "ultra", label: "Ultra HD", desc: "512 px · GFPGAN 85 %", icon: Sparkles },
];

/** Defaults de cada preset (espejo de backend/app/pipeline/pipeline.py) para mostrar los sliders. */
const DEFAULTS: Record<Quality, { enhancer: EnhancerName; enhancer_blend: number; color_match: number; pixel_boost: 1 | 2 | 4 }> = {
  fast: { enhancer: "none", enhancer_blend: 0.8, color_match: 0, pixel_boost: 1 },
  balanced: { enhancer: "gfpgan_1.4", enhancer_blend: 0.6, color_match: 0.5, pixel_boost: 2 },
  ultra: { enhancer: "gfpgan_1.4", enhancer_blend: 0.85, color_match: 0.5, pixel_boost: 4 },
};

export function QualityPanel() {
  const { quality, setQuality, options, setOptions } = useStudio();
  const [advanced, setAdvanced] = useState(false);
  const d = DEFAULTS[quality];
  const enhancer = options.enhancer ?? d.enhancer;

  return (
    <PanelSection title="Calidad" icon={<Gauge />}>
      <div className="grid grid-cols-3 gap-1.5">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            onClick={() => {
              setQuality(p.id);
              setOptions({ enhancer: null, enhancer_blend: null, color_match: null, pixel_boost: null });
            }}
            className={cn(
              "flex flex-col items-center gap-1 rounded-xl px-1.5 py-2.5 text-center ring-1 ring-inset transition",
              quality === p.id ? "bg-violet-500/15 text-foreground ring-violet-400/40" : "text-muted-foreground ring-white/10 hover:bg-white/[0.04]",
            )}
          >
            <p.icon className={cn("size-4", quality === p.id && "text-violet-300")} />
            <span className="text-xs font-semibold">{p.label}</span>
            <span className="text-[10px] leading-tight opacity-80">{p.desc}</span>
          </button>
        ))}
      </div>

      <button onClick={() => setAdvanced((v) => !v)} className="flex w-full items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
        <Settings2 className="size-3.5" /> Ajustes avanzados
        <ChevronDown className={cn("ml-auto size-3.5 transition", advanced && "rotate-180")} />
      </button>
      {advanced && (
        <div className="space-y-4 rounded-xl bg-white/[0.02] p-3 ring-1 ring-inset ring-white/[0.06]">
          <div className="space-y-1.5">
            <span className="text-xs text-muted-foreground">Resolución del swap</span>
            <div className="grid grid-cols-3 gap-1">
              {([1, 2, 4] as const).map((b) => (
                <button
                  key={b}
                  onClick={() => setOptions({ pixel_boost: b })}
                  className={cn(
                    "rounded-md py-1 text-xs ring-1 ring-inset",
                    (options.pixel_boost ?? d.pixel_boost) === b ? "bg-white/10 ring-white/20" : "text-muted-foreground ring-white/[0.06]",
                  )}
                >
                  {128 * b} px
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <span className="text-xs text-muted-foreground">Restauración facial</span>
            <div className="grid grid-cols-3 gap-1">
              {(["none", "gfpgan_1.4", "codeformer"] as EnhancerName[]).map((e) => (
                <button
                  key={e}
                  onClick={() => setOptions({ enhancer: e })}
                  className={cn("rounded-md py-1 text-xs ring-1 ring-inset", enhancer === e ? "bg-white/10 ring-white/20" : "text-muted-foreground ring-white/[0.06]")}
                >
                  {e === "none" ? "Ninguna" : e === "codeformer" ? "CodeFormer" : "GFPGAN"}
                </button>
              ))}
            </div>
          </div>
          <Slider
            label="Intensidad de la restauración"
            value={options.enhancer_blend ?? d.enhancer_blend}
            onChange={(v) => setOptions({ enhancer_blend: v })}
            disabled={enhancer === "none"}
          />
          <Slider label="Igualar tono de piel" value={options.color_match ?? d.color_match} onChange={(v) => setOptions({ color_match: v })} />
          <Slider label="Suavidad del borde" value={options.mask_blur ?? 0.3} onChange={(v) => setOptions({ mask_blur: v })} />
          <Switch
            checked={options.region_mask ?? true}
            onChange={(v) => setOptions({ region_mask: v })}
            label="Máscara de región (sin pelo)"
            hint="Segmentación facial: solo se pega piel, ojos, nariz y boca"
          />
        </div>
      )}
    </PanelSection>
  );
}
