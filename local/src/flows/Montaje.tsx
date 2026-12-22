// "Crear montaje": 1) tu modelo facial, 2) la escena, 3) el resultado.
import { useEffect, useRef, useState } from "react";
import { Clapperboard, Images, Loader2, Pencil, RotateCcw, ShieldCheck, Sparkles, Wand2 } from "lucide-react";
import { engine, type Progress } from "../lib/engine";
import { MAX_FRAMES } from "../lib/anim";
import { canEncodeWebp } from "../lib/settings";
import { freeScene, imageResult, largestFace, loadScene, type Result, type Scene, secs } from "../lib/scene";
import {
  FacePicker, FileButton, Phase, PrimaryButton, ResultView, Reveal, SecondaryButton, Sheet, SourceGrid, Working,
} from "../components/ui";
import { ModelsGate } from "./ModelsGate";
import type { Ctx } from "./ctx";

const MAX_SOURCES = 5;
type Step = "model" | "scene" | "pick" | "work" | "ready" | "view";
const STEP_INDEX: Record<Step, number> = { model: 0, scene: 1, pick: 1, work: 2, ready: 2, view: 2 };

export function Montaje({ ctx, closing, onClose }: { ctx: Ctx; closing: boolean; onClose: () => void }) {
  const mine = ctx.sources.filter((s) => s.group === "self");
  const okCount = mine.filter((s) => s.state === "ok").length;
  const [step, setStep] = useState<Step>(ctx.modelReady ? "scene" : "model");
  const [scene, setScene] = useState<Scene | null>(null);
  const [sceneBusy, setSceneBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  // al cerrar la ventana a mitad de un montaje, se detiene
  useEffect(() => () => void (busy.current && engine.cancel()), []);

  const clearResult = () => {
    if (result) URL.revokeObjectURL(result.url);
    setResult(null);
  };

  const pickScene = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setError(null);
    setSceneBusy("Buscando caras…");
    try {
      const next = await loadScene(file, setSceneBusy);
      freeScene(scene);
      setScene(next);
      if (!next.faces.length) {
        setError(next.kind === "anim" ? "No encontré caras en el primer fotograma. Prueba con otra escena." : "No encontré caras en esta foto. Prueba con otra escena.");
        return;
      }
      const sel = [largestFace(next.faces)];
      setSelected(sel);
      if (next.faces.length === 1) process(next, sel);
      else setStep("pick");
    } catch (e) {
      setError((e as Error).message || "No se pudo leer el archivo");
    } finally {
      setSceneBusy(null);
    }
  };

  const process = async (sc: Scene, faces: number[]) => {
    const s = ctx.settings;
    setError(null);
    clearResult();
    setStep("work");
    setProgress({ label: "Preparando…", value: -1 });
    busy.current = true;
    const lock = await navigator.wakeLock?.request("screen").catch(() => null);
    try {
      let next: Result;
      if (sc.kind === "anim") {
        const step = s.fluency === "light" ? 2 : s.fluency === "full" ? 1 : sc.frames! > 40 ? 2 : 1;
        const format = s.animFormat === "same" && sc.format === "webp" && canEncodeWebp ? "webp" : "gif";
        const r = await engine.swapAnimation(faces, s.boost, s.color ? 0.5 : 0, s.occlusion, s.glasses, s.sweat, s.shape, null, format, step, setProgress);
        const blob = new Blob([r.bytes as Uint8Array<ArrayBuffer>], { type: r.mime });
        next = { url: URL.createObjectURL(blob), blob, ms: r.ms, ext: r.mime === "image/webp" ? "webp" : "gif", frames: r.frames };
      } else {
        next = await imageResult(await engine.swap(faces, s.boost, s.color ? 0.5 : 0, s.occlusion, s.glasses, s.sweat, s.shape, null, setProgress));
      }
      setResult(next);
      setStep("ready");
    } catch (e) {
      const msg = (e as Error).message;
      if (msg !== "Cancelado") setError(msg);
      setStep(sc.faces.length > 1 ? "pick" : "scene");
    } finally {
      busy.current = false;
      lock?.release().catch(() => {});
      setProgress(null);
    }
  };

  const anotherScene = () => {
    clearResult();
    freeScene(scene);
    setScene(null);
    setStep("scene");
  };

  const consent = (
    <label className="flex items-start gap-3 rounded-2xl bg-ink-800/60 p-3 text-sm">
      <input type="checkbox" checked={ctx.consent} onChange={(e) => ctx.setConsent(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-brand-500" />
      <span>
        <ShieldCheck className="mr-1 inline size-4 text-emerald-400" />
        Tengo permiso de las personas que aparecen y no usaré el resultado para engañar, acosar ni suplantar a nadie.
      </span>
    </label>
  );
  const errorBox = error && <p className="rounded-2xl bg-rose-500/10 p-3 text-sm text-rose-300">{error}</p>;

  return (
    <Sheet title="Crear montaje" icon={<Wand2 className="size-5" />} steps={["Tu modelo", "Escena", "Resultado"]} step={STEP_INDEX[step]} closing={closing} onClose={onClose}>
      {!ctx.models?.cached ? (
        <ModelsGate ctx={ctx} />
      ) : step === "model" ? (
        <Phase id="model">
          <div>
            <h3 className="text-lg font-semibold">Genera tu modelo facial</h3>
            <p className="mt-1 text-sm text-ink-400">
              Agrega fotos de tu cara: de frente, con buena luz y sin nada que la tape. Con varias fotos (hasta {MAX_SOURCES}) el modelo se parece
              más a ti. Se guarda solo en este teléfono.
            </p>
          </div>
          {mine.length ? (
            <SourceGrid items={mine} max={MAX_SOURCES} cols="grid-cols-3" onAdd={(f) => ctx.addSources(f, "self")} onRemove={ctx.removeSource} />
          ) : (
            <FileButton label="Agregar fotos de tu cara" hint={`De 1 a ${MAX_SOURCES} fotos`} multiple onFiles={(f) => ctx.addSources(f, "self")} />
          )}
          {mine.some((s) => s.state === "noface") && (
            <p className="text-xs text-sun-300">En las fotos marcadas «Sin cara» no se ve bien una cara: quítalas o cámbialas.</p>
          )}
          <PrimaryButton
            disabled={!okCount || mine.some((s) => s.state === "checking")}
            onClick={async () => {
              await ctx.saveModel();
              setStep("scene");
            }}
          >
            <Sparkles className="size-4" /> {ctx.modelReady ? "Guardar mi modelo" : "Generar modelo"}
          </PrimaryButton>
        </Phase>
      ) : step === "scene" ? (
        <Phase id="scene">
          <ModelCard photos={mine.filter((s) => s.state === "ok").map((s) => s.url)} onEdit={() => setStep("model")} />
          <div>
            <h3 className="text-lg font-semibold">Agrega la escena</h3>
            <p className="mt-1 text-sm text-ink-400">La foto, GIF o WebP animado donde va tu cara.</p>
          </div>
          {consent}
          <FileButton
            label="Agregar escena"
            hint="Foto, GIF o WebP animado"
            busy={sceneBusy}
            disabled={!ctx.consent || !okCount}
            onFiles={pickScene}
          />
          {errorBox}
        </Phase>
      ) : step === "pick" && scene ? (
        <Phase id="pick">
          <div>
            <h3 className="text-lg font-semibold">¿Qué cara cambio?</h3>
            <p className="mt-1 text-sm text-ink-400">
              Hay {scene.faces.length} caras. Toca las que quieres reemplazar por la tuya.
              {scene.kind === "anim" && " En el resto de fotogramas se siguen solas."}
            </p>
          </div>
          <FacePicker
            poster={scene.poster}
            width={scene.width}
            height={scene.height}
            faces={scene.faces}
            selected={selected}
            onToggle={(i) => setSelected((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i].sort((a, b) => a - b)))}
          />
          <AnimInfo scene={scene} />
          {errorBox}
          <PrimaryButton disabled={!selected.length} onClick={() => process(scene, selected)}>
            <Sparkles className="size-4" /> Procesar escena
          </PrimaryButton>
          <SecondaryButton onClick={anotherScene}>
            <Images className="size-4" /> Elegir otra escena
          </SecondaryButton>
        </Phase>
      ) : step === "work" && progress ? (
        <Phase id="work">
          <Working poster={scene?.poster} progress={progress} onCancel={() => engine.cancel()} anim={scene?.kind === "anim"} />
        </Phase>
      ) : step === "ready" && result ? (
        <Phase id="ready">
          <Reveal url={result.url} onShow={() => setStep("view")} />
        </Phase>
      ) : step === "view" && result ? (
        <Phase id="view">
          <ResultView
            result={result}
            original={scene?.original}
            note={<p className="text-center text-xs text-ink-500">El archivo lleva una marca interna que indica que fue generado con IA.</p>}
          />
          <SecondaryButton onClick={anotherScene}>
            <RotateCcw className="size-4" /> Otra escena con el mismo modelo
          </SecondaryButton>
        </Phase>
      ) : null}
    </Sheet>
  );
}

/** Resumen del modelo guardado: fotos apiladas y botón para editarlo. */
function ModelCard({ photos, onEdit }: { photos: string[]; onEdit: () => void }) {
  if (!photos.length)
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-ink-800 p-3 text-sm text-ink-400">
        <Loader2 className="size-5 animate-spin text-brand-400" /> Cargando tu modelo…
      </div>
    );
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-3">
      <div className="flex -space-x-3">
        {photos.slice(0, 3).map((u) => (
          <img key={u} src={u} alt="" className="size-10 rounded-full border-2 border-ink-900 object-cover" />
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">Tu modelo está listo</div>
        <div className="text-xs text-ink-400">
          {photos.length} foto{photos.length > 1 ? "s" : ""} de tu cara
        </div>
      </div>
      <button onClick={onEdit} className="flex items-center gap-1 rounded-full bg-ink-800 px-3 py-1.5 text-xs font-medium active:bg-ink-700">
        <Pencil className="size-3" /> Editar
      </button>
    </div>
  );
}

function AnimInfo({ scene }: { scene: Scene }) {
  if (scene.kind !== "anim") return null;
  return (
    <p className="flex items-start gap-2 text-xs text-ink-500">
      <Clapperboard className="size-4 shrink-0 text-sun-400" />
      <span>
        {scene.format === "webp" ? "WebP" : "GIF"} · {scene.frames} fotogramas · {secs(scene.durationMs!)} s.
        {scene.sourceFrames! > scene.frames! && ` El original tiene ${scene.sourceFrames}: se usarán ${MAX_FRAMES} repartidos, con la misma duración.`}
      </span>
    </p>
  );
}
