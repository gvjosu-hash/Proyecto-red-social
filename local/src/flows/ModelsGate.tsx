// Descarga de los modelos de IA (solo en la versión web; en Android ya vienen incluidos).
import { useState } from "react";
import { CloudDownload } from "lucide-react";
import { engine, type Progress } from "../lib/engine";
import { formatMB } from "../lib/image";
import { Phase, PrimaryButton, ProgressBar } from "../components/ui";
import type { Ctx } from "./ctx";

export function ModelsGate({ ctx }: { ctx: Ctx }) {
  const [download, setDownload] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const m = ctx.models;
  const start = async () => {
    setError(null);
    setDownload({ label: "Descargando modelos", value: 0 });
    try {
      if (navigator.storage?.persist) await navigator.storage.persist().catch(() => false);
      await engine.download(setDownload);
      await ctx.refreshModels();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDownload(null);
    }
  };
  return (
    <Phase id="gate">
      <div className="flex flex-col items-center gap-3 pt-2 text-center">
        <span className="grid size-14 place-items-center rounded-2xl bg-brand-500/15 text-brand-300">
          <CloudDownload className="size-7" />
        </span>
        <h3 className="text-lg font-semibold">{m?.partial ? "Hay una actualización de los modelos" : "Primero, los modelos de IA"}</h3>
        <p className="text-sm text-ink-400">
          {m?.partial
            ? `Son ${formatMB(m.size)} con mejoras de calidad y velocidad. Lo que ya descargaste se conserva.`
            : `Se descargan una sola vez (unos ${m ? formatMB(m.size) : "600 MB"}, mejor con Wi-Fi) y quedan guardados. Nada de lo que hagas sale de tu teléfono.`}
        </p>
      </div>
      {download ? (
        <ProgressBar p={download} />
      ) : (
        <PrimaryButton onClick={start} disabled={!m}>
          {m?.partial ? "Actualizar modelos" : "Descargar modelos"}
        </PrimaryButton>
      )}
      {error && <p className="text-sm text-rose-400">{error}</p>}
    </Phase>
  );
}
