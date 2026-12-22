// "Nuestro bebé": 1) las dos personas, 2) cómo será, 3) el resultado.
import { useEffect, useRef, useState } from "react";
import { Baby as BabyIcon, ChevronRight, Images, RotateCcw, ShieldCheck, SlidersHorizontal, Sparkles } from "lucide-react";
import { engine, type Progress } from "../lib/engine";
import { formatMB } from "../lib/image";
import { freeScene, imageResult, largestFace, loadScene, type Result, type Scene } from "../lib/scene";
import {
  Choice, FacePicker, FileButton, Phase, PrimaryButton, ResultView, Reveal, SecondaryButton, Sheet, SourceGrid, Working,
} from "../components/ui";
import { ModelsGate } from "./ModelsGate";
import type { Ctx } from "./ctx";

const MAX_PARENT = 3;
/**
 * Con foto base: peso de la persona 1 para cada posición del deslizador. El efecto
 * es muy brusco fuera de este rango (domina una sola persona y aparecen rasgos de
 * adulto, como barba), por eso es tan estrecho.
 */
const MIX = [0.58, 0.54, 0.5, 0.46, 0.42];
/** Desde cero: se mezclan los modelos de cara completos, el efecto es gradual. */
const MIX_GEN = [0.8, 0.65, 0.5, 0.35, 0.2];
const MIX_LABEL = ["Mucho más a la persona 1", "Algo más a la persona 1", "Mitad y mitad", "Algo más a la persona 2", "Mucho más a la persona 2"];
/** Factor sobre la "edad media de niño" que aprendió el generador (más alto = más pequeño). */
const AGES = [
  { t: "Bebé", d: "~1-2 años", v: 1.5 },
  { t: "Pequeño", d: "~4 años", v: 1.1 },
  { t: "Mayor", d: "~8 años", v: 0.8 },
];

type Step = "parents" | "options" | "work" | "ready" | "view";
const STEP_INDEX: Record<Step, number> = { parents: 0, options: 1, work: 2, ready: 2, view: 2 };

export function Baby({ ctx, closing, onClose }: { ctx: Ctx; closing: boolean; onClose: () => void }) {
  const ok = (g: "a" | "b") => ctx.sources.some((s) => s.group === g && s.state === "ok");
  const [step, setStep] = useState<Step>("parents");
  const [mix, setMix] = useState(2);
  const [auto, setAuto] = useState(true);
  const [sex, setSex] = useState<"boy" | "girl">("girl");
  const [ageIdx, setAgeIdx] = useState(1);
  const [scene, setScene] = useState<Scene | null>(null);
  const [sceneBusy, setSceneBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [consent, setConsent] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  useEffect(() => () => void (busy.current && engine.cancel()), []);

  const pickScene = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setError(null);
    setSceneBusy("Buscando caras…");
    try {
      const next = await loadScene(file, setSceneBusy);
      freeScene(scene);
      setScene(next);
      setSelected(next.faces.length ? [largestFace(next.faces)] : []);
      if (!next.faces.length) setError("No encontré caras en esta foto. Prueba con otra.");
    } catch (e) {
      setError((e as Error).message || "No se pudo leer el archivo");
    } finally {
      setSceneBusy(null);
    }
  };

  const create = async () => {
    setError(null);
    setStep("work");
    setProgress({ label: "Preparando…", value: -1 });
    busy.current = true;
    const lock = await navigator.wakeLock?.request("screen").catch(() => null);
    const s = ctx.settings;
    try {
      let next: Result;
      if (auto) {
        next = await imageResult(await engine.generateBaby(MIX_GEN[mix], sex, AGES[ageIdx].v, (Math.random() * 2 ** 32) >>> 0, setProgress), true);
        if (ctx.models?.babyMissing) ctx.refreshModels();
      } else if (scene!.kind === "anim") {
        const r = await engine.swapAnimation(selected, s.boost, s.color ? 0.5 : 0, s.occlusion, s.glasses, s.sweat, 0, MIX[mix], "gif", scene!.frames! > 40 ? 2 : 1, setProgress);
        const blob = new Blob([r.bytes as Uint8Array<ArrayBuffer>], { type: r.mime });
        next = { url: URL.createObjectURL(blob), blob, ms: r.ms, ext: "gif", frames: r.frames };
      } else {
        next = await imageResult(await engine.swap(selected, s.boost, s.color ? 0.5 : 0, s.occlusion, s.glasses, s.sweat, 0, MIX[mix], setProgress));
      }
      if (result) URL.revokeObjectURL(result.url);
      setResult(next);
      setStep("ready");
    } catch (e) {
      const msg = (e as Error).message;
      if (msg !== "Cancelado") setError(msg);
      setStep("options");
    } finally {
      busy.current = false;
      lock?.release().catch(() => {});
      setProgress(null);
    }
  };

  const ready = auto || (!!scene && selected.length > 0);

  return (
    <Sheet title="Nuestro bebé" icon={<BabyIcon className="size-5" />} steps={["Las dos personas", "Cómo será", "Resultado"]} step={STEP_INDEX[step]} closing={closing} onClose={onClose}>
      {!ctx.models?.cached ? (
        <ModelsGate ctx={ctx} />
      ) : step === "parents" ? (
        <Phase id="parents">
          <div>
            <h3 className="text-lg font-semibold">Las dos personas</h3>
            <p className="mt-1 text-sm text-ink-400">Una foto de cada uno (hasta {MAX_PARENT}), de frente y con buena luz.</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {(["a", "b"] as const).map((g, i) => (
              <div key={g}>
                <div className="mb-1.5 text-xs font-medium text-ink-400">Persona {i + 1}</div>
                <SourceGrid
                  items={ctx.sources.filter((s) => s.group === g)}
                  max={MAX_PARENT}
                  cols="grid-cols-2"
                  onAdd={(f) => ctx.addSources(f, g)}
                  onRemove={ctx.removeSource}
                />
              </div>
            ))}
          </div>
          <div>
            <div className="mb-1 flex justify-between text-xs text-ink-400">
              <span>Persona 1</span>
              <span className="font-medium text-ink-200">{MIX_LABEL[mix]}</span>
              <span>Persona 2</span>
            </div>
            <input
              type="range"
              min={0}
              max={MIX.length - 1}
              step={1}
              value={mix}
              onChange={(e) => setMix(Number(e.target.value))}
              aria-label="¿A quién se parece más?"
              className="w-full accent-brand-500"
            />
          </div>
          <PrimaryButton disabled={!ok("a") || !ok("b")} onClick={() => setStep("options")}>
            Continuar <ChevronRight className="size-4" />
          </PrimaryButton>
          {(!ok("a") || !ok("b")) && <p className="-mt-2 text-center text-xs text-ink-500">Falta una foto con cara de la persona {ok("a") ? 2 : 1}</p>}
        </Phase>
      ) : step === "options" ? (
        <Phase id="options">
          <div className="grid grid-cols-2 gap-2">
            <Choice on={auto} onClick={() => setAuto(true)} title="Crear desde cero" desc="Generado por IA" />
            <Choice on={!auto} onClick={() => setAuto(false)} title="Usar una foto" desc="p. ej. de cuando eran pequeños" />
          </div>
          {auto ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Choice on={sex === "girl"} onClick={() => setSex("girl")} title="Niña" />
                <Choice on={sex === "boy"} onClick={() => setSex("boy")} title="Niño" />
              </div>
              <div className="grid grid-cols-3 gap-2">
                {AGES.map((a, i) => (
                  <Choice key={a.v} on={ageIdx === i} onClick={() => setAgeIdx(i)} title={a.t} desc={a.d} />
                ))}
              </div>
              {ctx.models && ctx.models.babyMissing > 0 && (
                <p className="text-xs text-ink-500">La primera vez descarga el modelo de bebés ({formatMB(ctx.models.babyMissing)}); luego queda guardado.</p>
              )}
            </>
          ) : scene && scene.faces.length ? (
            <>
              <FacePicker
                poster={scene.poster}
                width={scene.width}
                height={scene.height}
                faces={scene.faces}
                selected={selected}
                onToggle={(i) => setSelected((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i].sort((a, b) => a - b)))}
              />
              <FileButton className="py-3" label="Elegir otra foto" busy={sceneBusy} onFiles={pickScene} />
            </>
          ) : (
            <FileButton label="Elegir la foto del niño o niña" hint="El pelo, la ropa y la pose salen de aquí" busy={sceneBusy} onFiles={pickScene} />
          )}
          <label className="flex items-start gap-3 rounded-2xl bg-ink-800/60 p-3 text-sm">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-brand-500" />
            <span>
              <ShieldCheck className="mr-1 inline size-4 text-emerald-400" />
              Las dos personas están de acuerdo{auto ? "" : ", tengo permiso para usar la foto del niño o niña"} y no usaré el resultado para engañar ni acosar a nadie.
            </span>
          </label>
          {error && <p className="rounded-2xl bg-rose-500/10 p-3 text-sm text-rose-300">{error}</p>}
          <PrimaryButton disabled={!ready || !consent || !!sceneBusy} onClick={create}>
            <Sparkles className="size-4" /> Crear nuestro bebé
          </PrimaryButton>
          <SecondaryButton onClick={() => setStep("parents")}>Volver</SecondaryButton>
        </Phase>
      ) : step === "work" && progress ? (
        <Phase id="work">
          <Working poster={auto ? undefined : scene?.poster} progress={progress} onCancel={() => engine.cancel()} />
        </Phase>
      ) : step === "ready" && result ? (
        <Phase id="ready">
          <Reveal url={result.url} onShow={() => setStep("view")} label="Ver a nuestro bebé" />
        </Phase>
      ) : step === "view" && result ? (
        <Phase id="view">
          <ResultView
            result={result}
            original={auto ? undefined : scene?.original}
            note={<p className="text-center text-xs text-sun-300">Es un juego: mezcla los rasgos de los dos, pero no predice cómo sería un hijo de verdad.</p>}
          />
          <SecondaryButton onClick={create}>
            {auto ? <Sparkles className="size-4" /> : <RotateCcw className="size-4" />} {auto ? "Crear otro bebé" : "Volver a crear"}
          </SecondaryButton>
          <SecondaryButton onClick={() => setStep("options")}>
            {auto ? <SlidersHorizontal className="size-4" /> : <Images className="size-4" />} Cambiar opciones
          </SecondaryButton>
        </Phase>
      ) : null}
    </Sheet>
  );
}
