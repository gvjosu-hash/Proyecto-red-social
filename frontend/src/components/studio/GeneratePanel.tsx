"use client";

import { Loader2, ShieldCheck, Wand2 } from "lucide-react";
import { useStudio } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

/** Consentimiento + botón de generar + progreso. */
export function GeneratePanel() {
  const { target, pairs, consent, setConsent, generate, busy, job, health } = useStudio();
  const needConsent = health?.require_consent ?? true;
  const nPairs = Object.keys(pairs).length;
  const running = busy.generate || (job && (job.status === "queued" || job.status === "running"));
  const reason = !target ? "Sube un target" : !nPairs ? "Asigna al menos una cara" : needConsent && !consent ? "Confirma el permiso" : null;

  return (
    <div className="space-y-3 border-t border-white/[0.06] bg-black/20 p-4">
      {needConsent && (
        <label className="flex cursor-pointer items-start gap-2.5 text-[11px] leading-snug text-muted-foreground">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 size-3.5 accent-violet-500" />
          <span>
            <ShieldCheck className="mr-1 inline size-3 text-violet-300" />
            Tengo el consentimiento de las personas cuyas caras uso y no usaré el resultado para engañar, suplantar ni dañar a nadie.
          </span>
        </label>
      )}
      <Button variant="glow" size="lg" className="w-full" disabled={!!reason || !!running} onClick={generate}>
        {running ? <Loader2 className="animate-spin" /> : <Wand2 />}
        {running ? "Generando…" : reason ?? `Generar${nPairs > 1 ? ` (${nPairs} caras)` : ""}`}
      </Button>
      {running && job && (
        <div className="space-y-1">
          <Progress value={job.progress} />
          <p className="text-[11px] text-muted-foreground">{job.stage}</p>
        </div>
      )}
    </div>
  );
}
