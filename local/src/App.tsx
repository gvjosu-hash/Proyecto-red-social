import { useEffect, useRef, useState } from "react";
import {
  Check, Download, ImagePlus, Loader2, RotateCcw, Share2, ShieldCheck, Smartphone, Sparkles, Trash2, Users, X,
} from "lucide-react";
import { engine, type ModelStatus, type Progress } from "./lib/engine";
import { decodeFile, formatMB, toPngBlob } from "./lib/image";
import type { Img, SceneFace } from "./lib/protocol";

interface Source {
  key: string;
  url: string;
  state: "checking" | "ok" | "noface";
}
interface Scene {
  url: string;
  width: number;
  height: number;
  faces: SceneFace[];
}
interface Result {
  url: string;
  blob: Blob;
  ms: number;
}

const MAX_SOURCES = 5;

export default function App() {
  const [models, setModels] = useState<ModelStatus | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [download, setDownload] = useState<Progress | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [scene, setScene] = useState<Scene | null>(null);
  const [sceneBusy, setSceneBusy] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [boost, setBoost] = useState(1);
  const [color, setColor] = useState(true);
  const [occlusion, setOcclusion] = useState(true);
  const [consent, setConsent] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    engine.status().then(setModels).catch((e: Error) => setModelError(e.message));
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

  const addSources = async (files: FileList | null) => {
    if (!files) return;
    const list = [...files].slice(0, MAX_SOURCES - sources.length);
    for (const file of list) {
      const key = crypto.randomUUID();
      try {
        const { img, url } = await decodeFile(file, 1280);
        setSources((s) => [...s, { key, url, state: "checking" }]);
        const { found } = await engine.addSource(key, img);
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
    setSceneBusy(true);
    setResult(null);
    setError(null);
    try {
      const { img, url } = await decodeFile(file, 2048);
      const faces = await engine.setScene(img);
      setScene({ url, width: img.width, height: img.height, faces });
      if (faces.length) {
        const area = (f: SceneFace) => (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]);
        const big = faces.reduce((bi, f, i) => (area(f) > area(faces[bi]) ? i : bi), 0);
        setSelected([big]);
      } else setSelected([]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSceneBusy(false);
    }
  };

  const toggleFace = (i: number) =>
    setSelected((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i].sort((a, b) => a - b)));

  const okSources = sources.filter((s) => s.state === "ok").length;
  const busy = !!progress;
  const missing = !models?.cached
    ? "Descarga primero los modelos"
    : !okSources
      ? "Añade una foto tuya con la cara visible"
      : !scene
        ? "Elige la foto de la escena"
        : !selected.length
          ? "Toca al menos una cara en la escena"
          : !consent
            ? "Confirma el consentimiento"
            : null;

  const generate = async () => {
    setError(null);
    setProgress({ label: "Preparando…", value: -1 });
    try {
      const out = await engine.swap(selected, boost, color ? 0.5 : 0, occlusion, setProgress);
      const blob = await toPngBlob(out as Img);
      if (result) URL.revokeObjectURL(result.url);
      setResult({ url: URL.createObjectURL(blob), blob, ms: out.ms });
      requestAnimationFrame(() => document.getElementById("resultado")?.scrollIntoView({ behavior: "smooth" }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProgress(null);
    }
  };

  const fileName = () => `faceswap-ia-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`;
  const save = () => {
    if (!result) return;
    const a = document.createElement("a");
    a.href = result.url;
    a.download = fileName();
    a.click();
  };
  const share = async () => {
    if (!result) return;
    const file = new File([result.blob], fileName(), { type: "image/png" });
    try {
      await navigator.share({ files: [file], title: "Montaje con IA" });
    } catch {
      /* cancelado */
    }
  };
  const canShare = typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [new File([], "x.png", { type: "image/png" })] });

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col gap-4 px-4 pt-5 pb-28">
      <header className="flex items-center gap-3">
        <div className="grid size-10 place-items-center rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-500 shadow-lg shadow-violet-500/20">
          <Sparkles className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg leading-tight font-semibold">FaceSwap Local</h1>
          <p className="flex items-center gap-1 text-xs text-zinc-400">
            <Smartphone className="size-3.5" /> Todo ocurre en tu teléfono · nada se sube a internet
          </p>
        </div>
      </header>

      {/* --------------------------------------------------------- Modelos */}
      <Card>
        {models?.cached ? (
          <div className="flex items-center gap-2 text-sm">
            <Check className="size-4 text-emerald-400" />
            <span>Modelos listos en este dispositivo</span>
            <span className="ml-auto text-xs text-zinc-500">{models.threads} hilo{models.threads > 1 ? "s" : ""}</span>
          </div>
        ) : null}
        {models?.cached && !models.persistent ? (
          <p className="mt-2 text-xs text-amber-300">
            El navegador no permitió guardarlos (¿modo incógnito o poco espacio?): se volverán a descargar la próxima vez.
          </p>
        ) : null}
        {models?.cached ? null : (
          <div className="space-y-3">
            <div>
              {models?.partial ? (
                <>
                  <h2 className="font-medium">Hay una mejora disponible</h2>
                  <p className="mt-1 text-sm text-zinc-400">
                    Falta un modelo nuevo de {formatMB(models.size)} que evita que la cara se dibuje encima de botellas, manos u
                    otros objetos. Lo que ya descargaste se conserva.
                  </p>
                </>
              ) : (
                <>
                  <h2 className="font-medium">Descarga los modelos de IA (una sola vez)</h2>
                  <p className="mt-1 text-sm text-zinc-400">
                    Son unos {models ? formatMB(models.size) : "520 MB"}. Mejor con Wi-Fi. Quedan guardados en el navegador para las
                    próximas veces.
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
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 py-3 font-medium active:bg-violet-700 disabled:opacity-50"
              >
                <Download className="size-4" /> {models?.partial ? "Descargar mejora" : "Descargar modelos"}
              </button>
            )}
          </div>
        )}
        {modelError && <p className="mt-2 text-sm text-rose-400">{modelError}</p>}
      </Card>

      {/* --------------------------------------------------------- Paso 1 */}
      <Card>
        <Step n={1} title="Tus fotos" hint={`Tu cara, de frente y con buena luz. Hasta ${MAX_SOURCES}: más fotos = parecido más fiel.`} />
        <div className="mt-3 grid grid-cols-4 gap-2">
          {sources.map((s) => (
            <div key={s.key} className="relative aspect-square overflow-hidden rounded-xl bg-zinc-800">
              <img src={s.url} alt="" className="size-full object-cover" />
              <span
                className={`absolute bottom-1 left-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                  s.state === "ok" ? "bg-emerald-500/90" : s.state === "noface" ? "bg-rose-500/90" : "bg-zinc-900/80"
                }`}
              >
                {s.state === "ok" ? "Cara ✓" : s.state === "noface" ? "Sin cara" : "…"}
              </span>
              <button
                onClick={() => removeSource(s.key)}
                aria-label="Quitar foto"
                className="absolute top-1 right-1 grid size-6 place-items-center rounded-full bg-zinc-950/70"
              >
                <X className="size-3.5" />
              </button>
            </div>
          ))}
          {sources.length < MAX_SOURCES && (
            <label className="grid aspect-square cursor-pointer place-items-center rounded-xl border border-dashed border-zinc-700 text-zinc-400 active:bg-zinc-800">
              <ImagePlus className="size-6" />
              <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => (addSources(e.target.files), (e.target.value = ""))} />
            </label>
          )}
        </div>
      </Card>

      {/* --------------------------------------------------------- Paso 2 */}
      <Card>
        <Step n={2} title="La escena" hint="La foto donde quieres poner tu cara. Toca las caras que quieres cambiar." />
        <div className="mt-3">
          {scene ? (
            <div className="space-y-2">
              <div className="relative overflow-hidden rounded-xl bg-zinc-800">
                <img src={scene.url} alt="Escena" className="block w-full" />
                {scene.faces.map((f, i) => {
                  const on = selected.includes(i);
                  return (
                    <button
                      key={i}
                      onClick={() => toggleFace(i)}
                      aria-label={`Cara ${i + 1}`}
                      aria-pressed={on}
                      className={`absolute rounded-lg border-2 transition ${on ? "border-violet-400 bg-violet-500/20" : "border-white/60 bg-transparent"}`}
                      style={{
                        left: `${(f.bbox[0] / scene.width) * 100}%`,
                        top: `${(f.bbox[1] / scene.height) * 100}%`,
                        width: `${((f.bbox[2] - f.bbox[0]) / scene.width) * 100}%`,
                        height: `${((f.bbox[3] - f.bbox[1]) / scene.height) * 100}%`,
                      }}
                    >
                      {on && <Check className="absolute -top-2.5 -right-2.5 size-5 rounded-full bg-violet-500 p-0.5" />}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2 text-sm text-zinc-400">
                <Users className="size-4" />
                {scene.faces.length
                  ? `${scene.faces.length} cara${scene.faces.length > 1 ? "s" : ""} · ${selected.length} seleccionada${selected.length !== 1 ? "s" : ""}`
                  : "No se encontraron caras en esta foto"}
                {scene.faces.length > 1 && (
                  <button className="ml-auto text-violet-300" onClick={() => setSelected(selected.length === scene.faces.length ? [] : scene.faces.map((_, i) => i))}>
                    {selected.length === scene.faces.length ? "Ninguna" : "Todas"}
                  </button>
                )}
                <label className={`cursor-pointer text-violet-300 ${scene.faces.length > 1 ? "" : "ml-auto"}`}>
                  Cambiar
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => (pickScene(e.target.files), (e.target.value = ""))} />
                </label>
              </div>
            </div>
          ) : (
            <label className="flex aspect-[4/3] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-zinc-700 text-zinc-400 active:bg-zinc-800">
              {sceneBusy ? <Loader2 className="size-6 animate-spin" /> : <ImagePlus className="size-7" />}
              <span className="text-sm">{sceneBusy ? "Buscando caras…" : "Elegir foto"}</span>
              <input type="file" accept="image/*" className="hidden" onChange={(e) => (pickScene(e.target.files), (e.target.value = ""))} />
            </label>
          )}
        </div>
      </Card>

      {/* --------------------------------------------------------- Opciones */}
      <Card>
        <Step n={3} title="Ajustes" />
        <div className="mt-3 grid grid-cols-2 gap-2">
          {[
            { k: 1, t: "Rápida", d: "128 px · segundos" },
            { k: 2, t: "Alta", d: "256 px · ~4× más lento" },
          ].map((o) => (
            <button
              key={o.k}
              onClick={() => setBoost(o.k)}
              className={`rounded-xl border p-3 text-left ${boost === o.k ? "border-violet-500 bg-violet-500/10" : "border-zinc-800"}`}
            >
              <div className="text-sm font-medium">{o.t}</div>
              <div className="text-xs text-zinc-400">{o.d}</div>
            </button>
          ))}
        </div>
        <label className="mt-3 flex items-center gap-3 text-sm">
          <input type="checkbox" checked={color} onChange={(e) => setColor(e.target.checked)} className="size-4 accent-violet-500" />
          Igualar el tono de piel con la escena
        </label>
        <label className="mt-3 flex items-start gap-3 text-sm">
          <input type="checkbox" checked={occlusion} onChange={(e) => setOcclusion(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-violet-500" />
          <span>
            Respetar lo que tapa la cara
            <span className="block text-xs text-zinc-500">Botellas, vasos, manos, micrófonos… quedan por delante de tu cara.</span>
          </span>
        </label>
        <label className="mt-3 flex items-start gap-3 rounded-xl bg-zinc-800/60 p-3 text-sm">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-violet-500" />
          <span>
            <ShieldCheck className="mr-1 inline size-4 text-emerald-400" />
            Tengo permiso de las personas que aparecen y no usaré el resultado para engañar, acosar ni suplantar a nadie.
          </span>
        </label>
      </Card>

      {error && <p className="rounded-xl bg-rose-500/10 p-3 text-sm text-rose-300">{error}</p>}

      {/* --------------------------------------------------------- Resultado */}
      {result && (
        <Card id="resultado">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-medium">Resultado</h2>
            <span className="text-xs text-zinc-500">{(result.ms / 1000).toFixed(1)} s</span>
          </div>
          <HoldCompare before={scene?.url ?? ""} after={result.url} />
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button onClick={save} className="flex items-center justify-center gap-2 rounded-xl bg-zinc-800 py-3 text-sm font-medium active:bg-zinc-700">
              <Download className="size-4" /> Guardar
            </button>
            {canShare ? (
              <button onClick={share} className="flex items-center justify-center gap-2 rounded-xl bg-zinc-800 py-3 text-sm font-medium active:bg-zinc-700">
                <Share2 className="size-4" /> Compartir
              </button>
            ) : (
              <button
                onClick={() => (URL.revokeObjectURL(result.url), setResult(null))}
                className="flex items-center justify-center gap-2 rounded-xl bg-zinc-800 py-3 text-sm font-medium active:bg-zinc-700"
              >
                <Trash2 className="size-4" /> Descartar
              </button>
            )}
          </div>
          <p className="mt-2 text-xs text-zinc-500">El archivo lleva una marca interna que indica que fue generado con IA.</p>
        </Card>
      )}

      {/* --------------------------------------------------------- Acción fija */}
      <div className="fixed inset-x-0 bottom-0 border-t border-zinc-800 bg-zinc-950/90 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="mx-auto max-w-xl">
          {progress ? (
            <ProgressBar p={progress} />
          ) : (
            <>
              <button
                onClick={generate}
                disabled={!!missing || busy}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 py-3.5 font-semibold disabled:from-zinc-800 disabled:to-zinc-800 disabled:text-zinc-500"
              >
                {result ? <RotateCcw className="size-4" /> : <Sparkles className="size-4" />}
                {result ? "Volver a crear" : "Crear montaje"}
              </button>
              {missing && <p className="mt-1.5 text-center text-xs text-zinc-500">{missing}</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Card({ children, id }: { children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
      {children}
    </section>
  );
}

function Step({ n, title, hint }: { n: number; title: string; hint?: string }) {
  return (
    <div className="flex gap-3">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-zinc-800 text-xs font-semibold">{n}</span>
      <div>
        <h2 className="leading-6 font-medium">{title}</h2>
        {hint && <p className="text-sm text-zinc-400">{hint}</p>}
      </div>
    </div>
  );
}

function ProgressBar({ p }: { p: Progress }) {
  const ind = p.value < 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2 text-sm">
        <Loader2 className="size-4 animate-spin text-violet-400" />
        <span className="truncate">{p.label}</span>
        {!ind && <span className="ml-auto text-zinc-400 tabular-nums">{Math.round(p.value * 100)}%</span>}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-zinc-800">
        <div
          className={`h-full rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-500 ${ind ? "w-1/3 animate-[slide_1.2s_ease-in-out_infinite]" : "transition-[width]"}`}
          style={ind ? undefined : { width: `${Math.max(2, p.value * 100)}%` }}
        />
      </div>
    </div>
  );
}

/** Mantén pulsado para ver el original. */
function HoldCompare({ before, after }: { before: string; after: string }) {
  const [hold, setHold] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      className="relative overflow-hidden rounded-xl bg-zinc-800 select-none"
      onPointerDown={() => setHold(true)}
      onPointerUp={() => setHold(false)}
      onPointerLeave={() => setHold(false)}
      onPointerCancel={() => setHold(false)}
      onContextMenu={(e) => e.preventDefault()}
      style={{ touchAction: "pan-y", WebkitTouchCallout: "none" }}
    >
      <img src={hold ? before : after} alt="Resultado" className="pointer-events-none block w-full" draggable={false} />
      <span className="absolute top-2 left-2 rounded-md bg-zinc-950/70 px-2 py-0.5 text-xs">
        {hold ? "Original" : "Mantén pulsado para ver el original"}
      </span>
    </div>
  );
}
