import { useEffect, useState } from "react";
import {
  Baby, Check, Clapperboard, Download, ImagePlus, Loader2, RotateCcw, Share2, ShieldCheck, Smartphone, Sparkles, Square, Trash2,
  Users, Wand2, X,
} from "lucide-react";
import { engine, gpuPreference, onNotice, type ModelStatus, type Progress } from "./lib/engine";
import { decodeFile, formatMB, toPngBlob } from "./lib/image";
import { MAX_FRAMES, decodeAnimation, isAnimatedFile } from "./lib/anim";
import type { Img, SceneFace } from "./lib/protocol";
import { LogoMark } from "./components/Logo";
import { isNative, nativeSave, nativeShare } from "./lib/native";

type Group = "self" | "a" | "b";
interface Source {
  key: string;
  group: Group;
  url: string;
  state: "checking" | "ok" | "noface";
}
interface Scene {
  kind: "image" | "anim";
  /** imagen que se muestra para elegir caras (en animaciones, el primer fotograma) */
  poster: string;
  /** original para comparar (en animaciones, el archivo animado) */
  original: string;
  width: number;
  height: number;
  faces: SceneFace[];
  frames?: number;
  sourceFrames?: number;
  durationMs?: number;
  format?: "gif" | "webp";
}
interface Result {
  url: string;
  blob: Blob;
  ms: number;
  ext: "png" | "gif" | "webp";
  frames?: number;
  /** bebé creado desde cero: no hay original con el que comparar */
  generated?: boolean;
}

const MAX_SOURCES = 5;
const MAX_PARENT = 3;
/**
 * Modo bebé: peso de la persona 1 para cada posición del deslizador. El efecto es
 * muy brusco fuera de este rango (domina una sola persona y aparecen rasgos de
 * adulto, como barba), por eso es tan estrecho.
 */
const MIX = [0.58, 0.54, 0.5, 0.46, 0.42];
/** Edades del generador: factor sobre la "edad media de niño" que aprendió (más alto = más pequeño). */
const AGES = [
  { t: "Bebé", d: "~1-2 años", v: 1.5 },
  { t: "Pequeño", d: "~4 años", v: 1.1 },
  { t: "Mayor", d: "~8 años", v: 0.8 },
];
/** Modo "desde cero": se mezclan los modelos de cara completos, el efecto es gradual. */
const MIX_GEN = [0.8, 0.65, 0.5, 0.35, 0.2];
const MIX_LABEL = ["Mucho más a la persona 1", "Algo más a la persona 1", "Mitad y mitad", "Algo más a la persona 2", "Mucho más a la persona 2"];
const canEncodeWebp = (() => {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    return c.toDataURL("image/webp").startsWith("data:image/webp");
  } catch {
    return false;
  }
})();

export default function App() {
  const [models, setModels] = useState<ModelStatus | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [download, setDownload] = useState<Progress | null>(null);
  const [mode, setMode] = useState<"swap" | "baby">("swap");
  const [mix, setMix] = useState(2);
  const [babyAuto, setBabyAuto] = useState(true);
  const [sex, setSex] = useState<"boy" | "girl">("girl");
  const [ageIdx, setAgeIdx] = useState(1);
  const [sources, setSources] = useState<Source[]>([]);
  const [scene, setScene] = useState<Scene | null>(null);
  const [sceneBusy, setSceneBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [boost, setBoost] = useState(1);
  const [color, setColor] = useState(true);
  const [occlusion, setOcclusion] = useState(true);
  const [glasses, setGlasses] = useState(true);
  const [sweat, setSweat] = useState(true);
  const [outFormat, setOutFormat] = useState<"gif" | "webp">("gif");
  const [step, setStep] = useState(1);
  const [gpuNotice, setGpuNotice] = useState(false);
  const [consent, setConsent] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    engine.status().then(setModels).catch((e: Error) => setModelError(e.message));
    onNotice(() => {
      setGpuNotice(true);
      setModels((m) => (m ? { ...m, gpu: false } : m));
    });
  }, []);

  const startDownload = async () => {
    setModelError(null);
    setDownload({ label: "Descargando modelos", value: 0 });
    try {
      if (navigator.storage?.persist) await navigator.storage.persist().catch(() => false);
      await engine.download(setDownload);
      setModels(await engine.status());
    } catch (e) {
      setModelError((e as Error).message);
    } finally {
      setDownload(null);
    }
  };

  const addSources = async (files: FileList | null, group: Group) => {
    if (!files) return;
    const max = group === "self" ? MAX_SOURCES : MAX_PARENT;
    const list = [...files].slice(0, max - sources.filter((s) => s.group === group).length);
    for (const file of list) {
      const key = crypto.randomUUID();
      try {
        const { img, url } = await decodeFile(file, 1280);
        setSources((s) => [...s, { key, group, url, state: "checking" }]);
        const { found } = await engine.addSource(key, img, group);
        setSources((s) => s.map((x) => (x.key === key ? { ...x, state: found ? "ok" : "noface" } : x)));
      } catch (e) {
        setError((e as Error).message);
      }
    }
  };

  const removeSource = (key: string) => {
    setSources((s) => s.filter((x) => x.key !== key));
    engine.removeSource(key);
  };

  const pickScene = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setSceneBusy("Buscando caras…");
    if (result) URL.revokeObjectURL(result.url);
    setResult(null);
    setError(null);
    try {
      let next: Scene;
      if (await isAnimatedFile(file)) {
        setSceneBusy("Leyendo la animación…");
        const a = await decodeAnimation(file, (v) => setSceneBusy(`Leyendo la animación… ${Math.round(v * 100)}%`));
        const posterUrl = await imgToUrl(a.frames[0]);
        setSceneBusy("Buscando caras…");
        const faces = await engine.setAnimation(a.frames, a.delays);
        const format = file.type === "image/webp" || /\.webp$/i.test(file.name) ? "webp" : "gif";
        setOutFormat(format === "webp" && canEncodeWebp ? "webp" : "gif");
        setStep(a.delays.length > 40 ? 2 : 1);
        next = {
          kind: "anim", poster: posterUrl, original: URL.createObjectURL(file), width: a.width, height: a.height, faces,
          frames: a.delays.length, sourceFrames: a.sourceFrames, durationMs: a.delays.reduce((s, d) => s + d, 0), format,
        };
      } else {
        const { img, url } = await decodeFile(file, 2048);
        const faces = await engine.setScene(img);
        next = { kind: "image", poster: url, original: url, width: img.width, height: img.height, faces };
      }
      setScene(next);
      const faces = next.faces;
      if (faces.length) {
        const area = (f: SceneFace) => (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]);
        setSelected([faces.reduce((bi, f, i) => (area(f) > area(faces[bi]) ? i : bi), 0)]);
      } else setSelected([]);
    } catch (e) {
      setError((e as Error).message || "No se pudo leer el archivo");
    } finally {
      setSceneBusy(null);
    }
  };

  const toggleFace = (i: number) =>
    setSelected((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i].sort((a, b) => a - b)));

  const ok = (g: Group) => sources.some((s) => s.group === g && s.state === "ok");
  const baby = mode === "baby";
  const auto = baby && babyAuto;
  const isAnim = !auto && scene?.kind === "anim";
  const missing = !models?.cached
    ? "Descarga primero los modelos"
    : baby && !ok("a")
      ? "Añade una foto con la cara de la persona 1"
      : baby && !ok("b")
        ? "Añade una foto con la cara de la persona 2"
        : !baby && !ok("self")
      ? "Añade una foto tuya con la cara visible"
      : !auto && !scene
        ? baby ? "Elige la foto base del niño o niña" : "Elige la foto o el GIF de la escena"
        : !auto && !selected.length
          ? "Toca al menos una cara en la escena"
          : !consent
            ? "Confirma el consentimiento"
            : null;

  const mixValue = baby ? MIX[mix] : null;
  const generate = async () => {
    setError(null);
    setProgress({ label: "Preparando…", value: -1 });
    const lock = await navigator.wakeLock?.request("screen").catch(() => null);
    try {
      let next: Result;
      if (auto) {
        const out = await engine.generateBaby(MIX_GEN[mix], sex, AGES[ageIdx].v, (Math.random() * 2 ** 32) >>> 0, setProgress);
        const blob = await toPngBlob(out as Img);
        next = { url: URL.createObjectURL(blob), blob, ms: out.ms, ext: "png", generated: true };
      } else if (isAnim) {
        const r = await engine.swapAnimation(selected, boost, color ? 0.5 : 0, occlusion, glasses, sweat, mixValue, outFormat, step, setProgress);
        const blob = new Blob([r.bytes as Uint8Array<ArrayBuffer>], { type: r.mime });
        next = { url: URL.createObjectURL(blob), blob, ms: r.ms, ext: r.mime === "image/webp" ? "webp" : "gif", frames: r.frames };
      } else {
        const out = await engine.swap(selected, boost, color ? 0.5 : 0, occlusion, glasses, sweat, mixValue, setProgress);
        const blob = await toPngBlob(out as Img);
        next = { url: URL.createObjectURL(blob), blob, ms: out.ms, ext: "png" };
      }
      if (result) URL.revokeObjectURL(result.url);
      if (auto && models?.babyMissing) setModels({ ...models, babyMissing: 0 });
      setResult(next);
      setNotice(null);
      requestAnimationFrame(() => document.getElementById("resultado")?.scrollIntoView({ behavior: "smooth" }));
    } catch (e) {
      const msg = (e as Error).message;
      if (msg !== "Cancelado") setError(msg);
    } finally {
      lock?.release().catch(() => {});
      setProgress(null);
    }
  };

  const fileName = (ext: string) => `mueca-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${ext}`;
  const [notice, setNotice] = useState<string | null>(null);
  const save = async () => {
    if (!result) return;
    if (isNative) {
      try {
        setNotice(`Guardado en ${await nativeSave(result.blob, fileName(result.ext))}`);
      } catch {
        await nativeShare(result.blob, fileName(result.ext)).catch(() => {}); // sin permiso: que el usuario elija dónde
      }
      return;
    }
    const a = document.createElement("a");
    a.href = result.url;
    a.download = fileName(result.ext);
    a.click();
  };
  const share = async () => {
    if (!result) return;
    if (isNative) return void (await nativeShare(result.blob, fileName(result.ext)).catch(() => {}));
    const file = new File([result.blob], fileName(result.ext), { type: result.blob.type });
    try {
      await navigator.share({ files: [file], title: "Hecho con Mueca" });
    } catch {
      /* cancelado */
    }
  };
  const canShare = isNative || !!navigator.canShare?.({ files: [new File([], "x.png", { type: "image/png" })] });

  const secs = (ms: number) => (ms / 1000).toFixed(1).replace(".", ",");

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col gap-4 px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-32">
      <header className="flex items-center gap-3">
        <LogoMark className="size-11 shrink-0 drop-shadow-[0_6px_18px_rgba(255,106,77,0.35)]" />
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl leading-none font-semibold tracking-tight">Mueca</h1>
          <p className="mt-1 flex items-center gap-1 text-xs text-ink-400">
            <Smartphone className="size-3.5 shrink-0" /> Cambia caras en fotos y GIFs · todo en tu teléfono
          </p>
        </div>
      </header>

      {/* --------------------------------------------------------- Modelos */}
      <Card>
        {models?.cached ? (
          <div className="flex items-center gap-2 text-sm">
            <Check className="size-4 text-emerald-400" />
            <span>Modelos listos en este dispositivo</span>
            <span className="ml-auto text-xs text-ink-500">{models.gpu ? "GPU" : `CPU · ${models.threads} hilo${models.threads > 1 ? "s" : ""}`}</span>
          </div>
        ) : null}
        {gpuNotice && (
          <p className="mt-2 text-xs text-sun-300">
            La GPU de este teléfono dio un resultado incorrecto, así que Mueca sigue con la CPU (más lenta, pero fiable). No se
            volverá a usar la GPU en este dispositivo salvo que la actives en Ajustes.
          </p>
        )}
        {models?.cached && !models.persistent ? (
          <p className="mt-2 text-xs text-sun-300">
            El navegador no permitió guardarlos (¿modo incógnito o poco espacio?): se volverán a descargar la próxima vez.
          </p>
        ) : null}
        {models?.cached ? null : (
          <div className="space-y-3">
            <div>
              {models?.partial ? (
                <>
                  <h2 className="font-medium">Hay una actualización de los modelos</h2>
                  <p className="mt-1 text-sm text-ink-400">
                    Son {formatMB(models.size)}: activa la aceleración por GPU (GIFs mucho más rápidos) y mejoras de calidad. Lo
                    demás que ya descargaste se conserva.
                  </p>
                </>
              ) : (
                <>
                  <h2 className="font-medium">Descarga los modelos de IA (una sola vez)</h2>
                  <p className="mt-1 text-sm text-ink-400">
                    Son unos {models ? formatMB(models.size) : "595 MB"}. Mejor con Wi-Fi. Quedan guardados en el navegador para las
                    próximas veces y nada de lo que hagas sale de tu teléfono.
                  </p>
                </>
              )}
            </div>
            {download ? (
              <ProgressBar p={download} />
            ) : (
              <button
                onClick={startDownload}
                disabled={!models}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-500 py-3 font-semibold text-ink-950 active:bg-brand-600 disabled:opacity-50"
              >
                <Download className="size-4" /> {models?.partial ? "Actualizar modelos" : "Descargar modelos"}
              </button>
            )}
          </div>
        )}
        {modelError && <p className="mt-2 text-sm text-rose-400">{modelError}</p>}
      </Card>

      {/* --------------------------------------------------------- Modo */}
      <div role="tablist" aria-label="Modo" className="grid grid-cols-2 gap-1 rounded-2xl border border-ink-800 bg-ink-900/70 p-1">
        {([
          { k: "swap", t: "Cambiar cara", I: Wand2 },
          { k: "baby", t: "Nuestro bebé", I: Baby },
        ] as const).map(({ k, t, I }) => (
          <button
            key={k}
            role="tab"
            aria-selected={mode === k}
            onClick={() => setMode(k)}
            className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-medium transition ${
              mode === k ? "bg-gradient-to-r from-brand-500 to-sun-400 text-ink-950" : "text-ink-400 active:bg-ink-800"
            }`}
          >
            <I className="size-4" /> {t}
          </button>
        ))}
      </div>

      {/* --------------------------------------------------------- Paso 1 */}
      {baby ? (
        <Card>
          <Step n={1} title="Las dos personas" hint="Una foto de cada uno (hasta 3), de frente y con buena luz. Mueca mezcla los rasgos de los dos." />
          <div className="mt-3 grid grid-cols-2 gap-3">
            {(["a", "b"] as const).map((g, i) => (
              <div key={g}>
                <div className="mb-1.5 text-xs font-medium text-ink-400">Persona {i + 1}</div>
                <SourceGrid
                  items={sources.filter((s) => s.group === g)}
                  max={MAX_PARENT}
                  cols="grid-cols-2"
                  onAdd={(f) => addSources(f, g)}
                  onRemove={removeSource}
                />
              </div>
            ))}
          </div>
          <div className="mt-4">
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
        </Card>
      ) : (
        <Card>
          <Step n={1} title="Tus fotos" hint={`Tu cara, de frente y con buena luz. Hasta ${MAX_SOURCES}: más fotos = parecido más fiel.`} />
          <div className="mt-3">
            <SourceGrid
              items={sources.filter((s) => s.group === "self")}
              max={MAX_SOURCES}
              cols="grid-cols-4"
              onAdd={(f) => addSources(f, "self")}
              onRemove={removeSource}
            />
          </div>
        </Card>
      )}

      {/* --------------------------------------------------------- Paso 2 */}
      <Card>
        {baby ? (
          <>
            <Step n={2} title="El bebé" hint={babyAuto
              ? "Mueca lo crea desde cero con IA: cada vez sale un niño o niña distinto, con rasgos de los dos."
              : "Una foto de un niño o niña de frente: el pelo, la ropa y la pose salen de aquí; la cara, de los dos. También vale un GIF."} />
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Choice on={babyAuto} onClick={() => setBabyAuto(true)} title="Crear desde cero" desc="Generado por IA" />
              <Choice on={!babyAuto} onClick={() => setBabyAuto(false)} title="Usar una foto" desc="p. ej. de cuando eran pequeños" />
            </div>
            {babyAuto && (
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <Choice on={sex === "girl"} onClick={() => setSex("girl")} title="Niña" desc="" />
                  <Choice on={sex === "boy"} onClick={() => setSex("boy")} title="Niño" desc="" />
                </div>
                {models && models.babyMissing > 0 && (
                  <p className="text-xs text-ink-500">La primera vez descarga el modelo de bebés ({formatMB(models.babyMissing)}); luego queda guardado.</p>
                )}
                <div className="grid grid-cols-3 gap-2">
                  {AGES.map((a, i) => (
                    <Choice key={a.v} on={ageIdx === i} onClick={() => setAgeIdx(i)} title={a.t} desc={a.d} />
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <Step n={2} title="La escena" hint="Una foto, un GIF o un WebP animado. Toca las caras que quieres cambiar." />
        )}
        <div className={`mt-3 ${auto ? "hidden" : ""}`}>
          {scene ? (
            <div className="space-y-2">
              <div className="relative overflow-hidden rounded-xl bg-ink-800">
                <img src={scene.poster} alt="Escena" className="block w-full" />
                {isAnim && (
                  <span className="absolute top-2 left-2 flex items-center gap-1 rounded-md bg-ink-950/75 px-2 py-0.5 text-xs font-medium">
                    <Clapperboard className="size-3.5 text-sun-400" />
                    {scene.format === "webp" ? "WebP" : "GIF"} · {scene.frames} fotogramas · {secs(scene.durationMs!)} s
                  </span>
                )}
                {scene.faces.map((f, i) => {
                  const on = selected.includes(i);
                  return (
                    <button
                      key={i}
                      onClick={() => toggleFace(i)}
                      aria-label={`Cara ${i + 1}`}
                      aria-pressed={on}
                      className={`absolute rounded-lg border-2 transition ${on ? "border-brand-400 bg-brand-500/20" : "border-white/60 bg-transparent"}`}
                      style={{
                        left: `${(f.bbox[0] / scene.width) * 100}%`,
                        top: `${(f.bbox[1] / scene.height) * 100}%`,
                        width: `${((f.bbox[2] - f.bbox[0]) / scene.width) * 100}%`,
                        height: `${((f.bbox[3] - f.bbox[1]) / scene.height) * 100}%`,
                      }}
                    >
                      {on && <Check className="absolute -top-2.5 -right-2.5 size-5 rounded-full bg-brand-500 p-0.5 text-ink-950" />}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2 text-sm text-ink-400">
                <Users className="size-4 shrink-0" />
                <span className="min-w-0">
                  {scene.faces.length
                    ? `${scene.faces.length} cara${scene.faces.length > 1 ? "s" : ""} · ${selected.length} seleccionada${selected.length !== 1 ? "s" : ""}`
                    : isAnim
                      ? "No hay caras en el primer fotograma"
                      : "No se encontraron caras en esta foto"}
                </span>
                {scene.faces.length > 1 && (
                  <button className="ml-auto text-brand-300" onClick={() => setSelected(selected.length === scene.faces.length ? [] : scene.faces.map((_, i) => i))}>
                    {selected.length === scene.faces.length ? "Ninguna" : "Todas"}
                  </button>
                )}
                <label className={`cursor-pointer text-brand-300 ${scene.faces.length > 1 ? "" : "ml-auto"}`}>
                  Cambiar
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => (pickScene(e.target.files), (e.target.value = ""))} />
                </label>
              </div>
              {isAnim && (
                <p className="text-xs text-ink-500">
                  Eliges las caras en el primer fotograma; en el resto se siguen solas.
                  {scene.sourceFrames! > scene.frames! &&
                    ` El original tiene ${scene.sourceFrames} fotogramas: se usarán ${MAX_FRAMES} repartidos, con la misma duración.`}
                </p>
              )}
            </div>
          ) : (
            <label className="flex aspect-[4/3] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-ink-700 text-ink-400 active:bg-ink-800">
              {sceneBusy ? <Loader2 className="size-6 animate-spin text-brand-400" /> : <ImagePlus className="size-7" />}
              <span className="text-sm">{sceneBusy ?? (baby ? "Elegir la foto del niño o niña" : "Elegir foto o GIF")}</span>
              <input type="file" accept="image/*" className="hidden" onChange={(e) => (pickScene(e.target.files), (e.target.value = ""))} />
            </label>
          )}
          {scene && sceneBusy && (
            <p className="mt-2 flex items-center gap-2 text-sm text-ink-400">
              <Loader2 className="size-4 animate-spin text-brand-400" /> {sceneBusy}
            </p>
          )}
        </div>
      </Card>

      {/* --------------------------------------------------------- Opciones */}
      <Card>
        <Step n={3} title="Ajustes" />
        <div className="mt-3 grid grid-cols-2 gap-2">
          {[
            { k: 1, t: "Rápida", d: isAnim ? "128 px · recomendada" : "128 px · segundos" },
            { k: 2, t: "Alta", d: "256 px · ~3× más lento" },
          ].map((o) => (
            <Choice key={o.k} on={boost === o.k} onClick={() => setBoost(o.k)} title={o.t} desc={o.d} />
          ))}
        </div>
        {isAnim && (
          <div className="mt-3">
            <div className="mb-1.5 text-xs text-ink-400">Fluidez</div>
            <div className="grid grid-cols-2 gap-2">
              <Choice on={step === 1} onClick={() => setStep(1)} title="Completa" desc={`${scene!.frames} fotogramas`} />
              <Choice
                on={step === 2}
                onClick={() => setStep(2)}
                title="Ligera"
                desc={`${Math.ceil(scene!.frames! / 2)} fotogramas · 2× más rápido`}
              />
            </div>
          </div>
        )}
        {isAnim && (
          <div className="mt-3">
            <div className="mb-1.5 text-xs text-ink-400">Formato del resultado</div>
            <div className="grid grid-cols-2 gap-2">
              <Choice on={outFormat === "gif"} onClick={() => setOutFormat("gif")} title="GIF" desc="Funciona en todas partes" />
              <Choice
                on={outFormat === "webp"}
                onClick={() => canEncodeWebp && setOutFormat("webp")}
                disabled={!canEncodeWebp}
                title="WebP"
                desc={canEncodeWebp ? "Más calidad, menos peso" : "No disponible en este navegador"}
              />
            </div>
          </div>
        )}
        <label className="mt-3 flex items-center gap-3 text-sm">
          <input type="checkbox" checked={color} onChange={(e) => setColor(e.target.checked)} className="size-4 accent-brand-500" />
          Igualar el tono de piel con la escena
        </label>
        {!auto && (<>
        <label className="mt-3 flex items-start gap-3 text-sm">
          <input type="checkbox" checked={occlusion} onChange={(e) => setOcclusion(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-brand-500" />
          <span>
            Respetar lo que tapa la cara
            <span className="block text-xs text-ink-500">Botellas, vasos, manos, micrófonos… quedan por delante de tu cara.</span>
          </span>
        </label>
        <label className="mt-3 flex items-start gap-3 text-sm">
          <input type="checkbox" checked={glasses} onChange={(e) => setGlasses(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-brand-500" />
          <span>
            Conservar los lentes de la escena
            <span className="block text-xs text-ink-500">Si la persona lleva gafas o lentes de sol, se mantienen sobre tu cara.</span>
          </span>
        </label>
        <label className="mt-3 flex items-start gap-3 text-sm">
          <input type="checkbox" checked={sweat} onChange={(e) => setSweat(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-brand-500" />
          <span>
            Conservar sudor, gotas y brillos
            <span className="block text-xs text-ink-500">Gotas de sudor, agua o piel brillante de la escena pasan enteras a tu cara.</span>
          </span>
        </label>
        </>)}
        {"gpu" in navigator && (
          <label className="mt-3 flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={gpuPreference.enabled()}
              onChange={(e) => {
                gpuPreference.set(e.target.checked);
                location.reload();
              }}
              className="mt-0.5 size-4 shrink-0 accent-brand-500"
            />
            <span>
              Acelerar con la GPU
              <span className="block text-xs text-ink-500">
                Mucho más rápido si tu teléfono la soporta bien. Si da resultados raros, desactívalo (recarga la página).
              </span>
            </span>
          </label>
        )}
        <label className="mt-3 flex items-start gap-3 rounded-xl bg-ink-800/60 p-3 text-sm">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-brand-500" />
          <span>
            <ShieldCheck className="mr-1 inline size-4 text-emerald-400" />
            {baby
              ? "Las dos personas están de acuerdo, tengo permiso para usar la foto del niño o niña y no usaré el resultado para engañar ni acosar a nadie."
              : "Tengo permiso de las personas que aparecen y no usaré el resultado para engañar, acosar ni suplantar a nadie."}
          </span>
        </label>
      </Card>

      {error && <p className="rounded-xl bg-rose-500/10 p-3 text-sm text-rose-300">{error}</p>}

      {/* --------------------------------------------------------- Resultado */}
      {result && (
        <Card id="resultado">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold">Resultado</h2>
            <span className="text-xs text-ink-500">
              {result.ext.toUpperCase()} · {formatMB(result.blob.size, true)} · {secs(result.ms)} s
            </span>
          </div>
          {result.generated ? (
            <img src={result.url} alt="Resultado" className="block w-full rounded-xl bg-ink-800" />
          ) : (
            <HoldCompare before={scene?.original ?? ""} after={result.url} />
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button onClick={save} className="flex items-center justify-center gap-2 rounded-xl bg-ink-800 py-3 text-sm font-medium active:bg-ink-700">
              <Download className="size-4" /> Guardar
            </button>
            {canShare ? (
              <button onClick={share} className="flex items-center justify-center gap-2 rounded-xl bg-ink-800 py-3 text-sm font-medium active:bg-ink-700">
                <Share2 className="size-4" /> Compartir
              </button>
            ) : (
              <button
                onClick={() => (URL.revokeObjectURL(result.url), setResult(null))}
                className="flex items-center justify-center gap-2 rounded-xl bg-ink-800 py-3 text-sm font-medium active:bg-ink-700"
              >
                <Trash2 className="size-4" /> Descartar
              </button>
            )}
          </div>
          {notice && <p className="mt-2 text-xs text-emerald-400">{notice}</p>}
          {baby && (
            <p className="mt-2 text-xs text-sun-300">
              Es un juego: mezcla los rasgos de los dos sobre otra cara, pero no predice cómo sería un hijo de verdad.
            </p>
          )}
          <p className="mt-2 text-xs text-ink-500">El archivo lleva una marca interna que indica que fue generado con IA.</p>
        </Card>
      )}

      {/* --------------------------------------------------------- Acción fija */}
      <div className="fixed inset-x-0 bottom-0 border-t border-ink-800 bg-ink-950/90 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="mx-auto max-w-xl">
          {progress ? (
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <ProgressBar p={progress} />
                {isAnim && <p className="mt-1 text-[11px] text-ink-500">Mantén la app abierta mientras termina.</p>}
              </div>
              <button
                onClick={() => engine.cancel()}
                aria-label="Cancelar"
                className="grid size-10 shrink-0 place-items-center rounded-xl bg-ink-800 active:bg-ink-700"
              >
                <Square className="size-4 fill-current" />
              </button>
            </div>
          ) : (
            <>
              <button
                onClick={generate}
                disabled={!!missing || !!sceneBusy}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-500 to-sun-400 py-3.5 font-semibold text-ink-950 disabled:from-ink-800 disabled:to-ink-800 disabled:text-ink-500"
              >
                {result && !auto ? <RotateCcw className="size-4" /> : <Sparkles className="size-4" />}
                {auto ? (result?.generated ? "Crear otro bebé" : "Crear nuestro bebé") : result ? "Volver a crear" : baby ? "Crear nuestro bebé" : isAnim ? "Crear GIF" : "Crear montaje"}
              </button>
              {missing && <p className="mt-1.5 text-center text-xs text-ink-500">{missing}</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

async function imgToUrl(img: Img): Promise<string> {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return new Promise((r) => c.toBlob((b) => r(URL.createObjectURL(b!)), "image/jpeg", 0.9));
}

function SourceGrid({
  items, max, cols, onAdd, onRemove,
}: { items: Source[]; max: number; cols: string; onAdd: (f: FileList | null) => void; onRemove: (key: string) => void }) {
  return (
    <div className={`grid ${cols} gap-2`}>
      {items.map((s) => (
        <div key={s.key} className="relative aspect-square overflow-hidden rounded-xl bg-ink-800">
          <img src={s.url} alt="" className="size-full object-cover" />
          <span
            className={`absolute bottom-1 left-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
              s.state === "ok" ? "bg-emerald-500/90 text-ink-950" : s.state === "noface" ? "bg-rose-500/90" : "bg-ink-900/80"
            }`}
          >
            {s.state === "ok" ? "Cara ✓" : s.state === "noface" ? "Sin cara" : "…"}
          </span>
          <button
            onClick={() => onRemove(s.key)}
            aria-label="Quitar foto"
            className="absolute top-1 right-1 grid size-6 place-items-center rounded-full bg-ink-950/70"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ))}
      {items.length < max && (
        <label className="grid aspect-square cursor-pointer place-items-center rounded-xl border border-dashed border-ink-700 text-ink-400 active:bg-ink-800">
          <ImagePlus className="size-6" />
          <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => (onAdd(e.target.files), (e.target.value = ""))} />
        </label>
      )}
    </div>
  );
}

function Card({ children, id }: { children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="rounded-2xl border border-ink-800 bg-ink-900/70 p-4">
      {children}
    </section>
  );
}

function Step({ n, title, hint }: { n: number; title: string; hint?: string }) {
  return (
    <div className="flex gap-3">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-500/15 text-xs font-bold text-brand-300">{n}</span>
      <div>
        <h2 className="leading-6 font-medium">{title}</h2>
        {hint && <p className="text-sm text-ink-400">{hint}</p>}
      </div>
    </div>
  );
}

function Choice({ on, onClick, title, desc, disabled }: { on: boolean; onClick: () => void; title: string; desc: string; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      className={`rounded-xl border p-3 text-left disabled:opacity-40 ${on ? "border-brand-500 bg-brand-500/10" : "border-ink-800"}`}
    >
      <div className="text-sm font-medium">{title}</div>
      <div className="text-xs text-ink-400">{desc}</div>
    </button>
  );
}

function ProgressBar({ p }: { p: Progress }) {
  const ind = p.value < 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2 text-sm">
        <Loader2 className="size-4 shrink-0 animate-spin text-brand-400" />
        <span className="truncate">{p.label}</span>
        {!ind && <span className="ml-auto text-ink-400 tabular-nums">{Math.round(p.value * 100)}%</span>}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-ink-800">
        <div
          className={`h-full rounded-full bg-gradient-to-r from-brand-500 to-sun-400 ${ind ? "w-1/3 animate-[slide_1.2s_ease-in-out_infinite]" : "transition-[width]"}`}
          style={ind ? undefined : { width: `${Math.max(2, p.value * 100)}%` }}
        />
      </div>
    </div>
  );
}

/**
 * Mantén pulsado para ver el original. Las dos imágenes están siempre cargadas,
 * una encima de otra, y solo cambia la opacidad: sin parpadeos al soltar. Se
 * bloquean la selección de texto y el menú de "copiar/guardar" del teléfono, que
 * con una pulsación larga aparecían encima.
 */
function HoldCompare({ before, after }: { before: string; after: string }) {
  const [hold, setHold] = useState(false);
  const noSelect: React.CSSProperties = { userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" };
  return (
    <div
      className="relative overflow-hidden rounded-xl bg-ink-800 select-none"
      onPointerDown={(e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        setHold(true);
      }}
      onPointerUp={() => setHold(false)}
      onPointerLeave={() => setHold(false)}
      onPointerCancel={() => setHold(false)}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      style={{ ...noSelect, touchAction: "pan-y" }}
      aria-label="Resultado; mantén pulsado para ver el original"
      role="img"
    >
      <img src={after} alt="Resultado" className="pointer-events-none block w-full" draggable={false} style={noSelect} />
      <img
        src={before}
        alt=""
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 size-full object-contain transition-opacity duration-100 ${hold ? "opacity-100" : "opacity-0"}`}
        draggable={false}
        style={noSelect}
      />
      <span className="pointer-events-none absolute top-2 left-2 rounded-md bg-ink-950/70 px-2 py-0.5 text-xs" style={noSelect}>
        {hold ? "Original" : "Mantén pulsado para ver el original"}
      </span>
    </div>
  );
}
