import { useCallback, useEffect, useRef, useState } from "react";
import { Baby as BabyIcon, ChevronRight, Lock, Settings as Gear, Wand2 } from "lucide-react";
import { engine, onNotice, type ModelStatus } from "./lib/engine";
import { decodeFile, formatMB } from "./lib/image";
import { faceModel } from "./lib/faceModel";
import { useSettings } from "./lib/settings";
import { LogoMark } from "./components/Logo";
import type { Source } from "./components/ui";
import type { Ctx } from "./flows/ctx";
import { Montaje } from "./flows/Montaje";
import { Baby } from "./flows/Baby";
import { SettingsSheet } from "./flows/SettingsSheet";

type SheetKind = "montaje" | "baby" | "settings";
const LIMIT: Record<Source["group"], number> = { self: 5, a: 3, b: 3 };

export default function App() {
  const [models, setModels] = useState<ModelStatus | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [gpuNotice, setGpuNotice] = useState(false);
  const [settings, setSettings] = useSettings();
  const [sources, setSources] = useState<Source[]>([]);
  const [modelReady, setModelReady] = useState(false);
  const [consent, setConsent] = useState(false);
  const [sheet, setSheet] = useState<SheetKind | null>(null);
  const [closing, setClosing] = useState(false);
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;

  const refreshModels = useCallback(async () => setModels(await engine.status()), []);
  useEffect(() => {
    refreshModels().catch((e: Error) => setModelError(e.message));
    onNotice(() => {
      setGpuNotice(true);
      setModels((m) => (m ? { ...m, gpu: false } : m));
    });
  }, [refreshModels]);

  const addSources = useCallback(async (files: FileList | Blob[] | null, group: Source["group"]) => {
    if (!files) return;
    const have = sourcesRef.current.filter((s) => s.group === group).length;
    for (const file of [...files].slice(0, LIMIT[group] - have)) {
      const key = crypto.randomUUID();
      try {
        const { img, url } = await decodeFile(file, 1280);
        const blob = await fetch(url).then((r) => r.blob());
        setSources((s) => [...s, { key, group, url, blob, state: "checking" }]);
        const { found } = await engine.addSource(key, img, group);
        setSources((s) => s.map((x) => (x.key === key ? { ...x, state: found ? "ok" : "noface" } : x)));
      } catch {
        /* archivo que no es una imagen */
      }
    }
  }, []);

  // el modelo facial guardado se vuelve a cargar en cuanto los modelos de IA están listos
  const restored = useRef(false);
  useEffect(() => {
    if (!models?.cached || restored.current) return;
    restored.current = true;
    faceModel.load().then(async (photos) => {
      if (!photos.length) return;
      setModelReady(true);
      await addSources(photos, "self");
    });
  }, [models?.cached, addSources]);

  const removeSource = (key: string) => {
    setSources((s) => s.filter((x) => x.key !== key));
    engine.removeSource(key);
  };

  const ctx: Ctx = {
    models,
    refreshModels,
    settings,
    setSettings,
    sources,
    addSources,
    removeSource,
    modelReady,
    saveModel: async () => {
      await faceModel.save(sources.filter((s) => s.group === "self" && s.state === "ok").map((s) => s.blob));
      setModelReady(true);
    },
    deleteModel: async () => {
      await faceModel.clear();
      for (const s of sources.filter((x) => x.group === "self")) removeSource(s.key);
      setModelReady(false);
    },
    consent,
    setConsent,
  };

  // Cada ventana es una entrada del historial: el botón "atrás" del teléfono la cierra.
  const open = (k: SheetKind) => {
    history.pushState({ sheet: k }, "");
    setClosing(false);
    setSheet(k);
  };
  useEffect(() => {
    const onPop = () => {
      setClosing(true);
      setTimeout(() => {
        setSheet(null);
        setClosing(false);
      }, 220);
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  const close = useCallback(() => history.back(), []);

  const self = sources.filter((s) => s.group === "self" && s.state === "ok");

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-5 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <header className="flex flex-col items-center text-center">
        <LogoMark className="size-16 animate-[pop_.6s_cubic-bezier(.2,1.6,.4,1)] drop-shadow-[0_10px_30px_rgba(255,106,77,0.4)]" />
        <h1 className="font-display mt-4 text-4xl font-semibold tracking-tight">Mueca</h1>
        <p className="mt-1.5 text-sm text-ink-400">Pon tu cara en cualquier foto o GIF</p>
      </header>

      <nav className="mt-10 space-y-3" aria-label="Opciones">
        <MenuItem
          icon={<Wand2 className="size-6" />}
          title="Crear montaje"
          desc={modelReady && self.length ? "Tu modelo está listo · agrega una escena" : "Genera tu modelo y ponlo en una escena"}
          badge={modelReady && self.length ? <Avatars urls={self.map((s) => s.url)} /> : null}
          onClick={() => open("montaje")}
          featured
        />
        <MenuItem icon={<BabyIcon className="size-6" />} title="Nuestro bebé" desc="Mezcla los rasgos de dos personas en un niño o niña" onClick={() => open("baby")} />
        <MenuItem icon={<Gear className="size-6" />} title="Ajustes" desc="Calidad, lentes, sudor, GIFs y más" onClick={() => open("settings")} />
      </nav>

      <div className="mt-6 space-y-2 text-center text-xs">
        {models && !models.cached && (
          <p className="text-ink-400">
            {models.partial ? "Hay una actualización de los modelos" : `La primera vez se descargan los modelos de IA (${formatMB(models.size)})`}
          </p>
        )}
        {models?.cached && !models.persistent && (
          <p className="text-sun-300">El navegador no permitió guardar los modelos: se volverán a descargar la próxima vez.</p>
        )}
        {gpuNotice && <p className="text-sun-300">La GPU de este teléfono dio un resultado incorrecto: Mueca sigue con la CPU.</p>}
        {modelError && <p className="text-rose-400">{modelError}</p>}
      </div>

      <footer className="mt-auto flex items-center justify-center gap-1.5 pt-10 text-xs text-ink-500">
        <Lock className="size-3.5" /> Todo se procesa en tu teléfono. Nada se sube a internet.
      </footer>

      {sheet === "montaje" && <Montaje ctx={ctx} closing={closing} onClose={close} />}
      {sheet === "baby" && <Baby ctx={ctx} closing={closing} onClose={close} />}
      {sheet === "settings" && <SettingsSheet ctx={ctx} closing={closing} onClose={close} />}
    </div>
  );
}

function MenuItem({
  icon, title, desc, badge, featured, onClick,
}: { icon: React.ReactNode; title: string; desc: string; badge?: React.ReactNode; featured?: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`group flex w-full items-center gap-4 rounded-3xl border p-4 text-left transition active:scale-[0.98] ${
        featured ? "border-brand-500/30 bg-gradient-to-br from-brand-500/15 to-sun-400/5" : "border-ink-800 bg-ink-900/70 active:bg-ink-800"
      }`}
    >
      <span
        className={`grid size-12 shrink-0 place-items-center rounded-2xl ${
          featured ? "bg-gradient-to-br from-brand-500 to-sun-400 text-ink-950" : "bg-ink-800 text-brand-300"
        }`}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block text-sm text-ink-400">{desc}</span>
      </span>
      {badge}
      <ChevronRight className="size-5 shrink-0 text-ink-500 transition group-active:translate-x-0.5" />
    </button>
  );
}

function Avatars({ urls }: { urls: string[] }) {
  return (
    <span className="flex -space-x-2.5">
      {urls.slice(0, 3).map((u) => (
        <img key={u} src={u} alt="" className="size-8 rounded-full border-2 border-ink-900 object-cover" />
      ))}
    </span>
  );
}
