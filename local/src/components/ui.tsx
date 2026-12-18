// Piezas de interfaz compartidas por la pantalla de inicio y las ventanas flotantes.
import { useEffect, useState } from "react";
import { Check, Download, ImagePlus, Loader2, Share2, X } from "lucide-react";
import type { Progress } from "../lib/engine";
import type { SceneFace } from "../lib/protocol";
import { canShare, type Result, saveResult, secs, shareResult } from "../lib/scene";
import { formatMB } from "../lib/image";

export interface Source {
  key: string;
  group: "self" | "a" | "b";
  url: string;
  blob: Blob;
  state: "checking" | "ok" | "noface";
}

/**
 * Ventana flotante: hoja que sube desde abajo en el teléfono y diálogo centrado en
 * pantallas grandes. `closing` reproduce la animación de salida antes de desmontarla.
 */
export function Sheet({
  title, icon, steps, step, closing, onClose, children,
}: {
  title: string;
  icon: React.ReactNode;
  steps?: string[];
  step?: number;
  closing: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <div
        className={`absolute inset-0 bg-black/60 backdrop-blur-sm ${closing ? "animate-[fade-out_.22s_ease-in_forwards]" : "animate-[fade-in_.25s_ease-out]"}`}
        onClick={onClose}
      />
      <div
        className={`relative flex max-h-[94dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[1.75rem] border border-ink-800 bg-ink-900 shadow-2xl sm:rounded-[1.75rem] ${
          closing ? "animate-[sheet-out_.22s_ease-in_forwards]" : "animate-[sheet-in_.32s_cubic-bezier(.2,.9,.25,1)]"
        }`}
      >
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-ink-700 sm:hidden" />
        <header className="flex shrink-0 items-center gap-3 px-5 pt-3 pb-3">
          <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-sun-400 text-ink-950">{icon}</span>
          <h2 className="font-display flex-1 text-xl font-semibold">{title}</h2>
          <button onClick={onClose} aria-label="Cerrar" className="grid size-9 place-items-center rounded-full bg-ink-800 text-ink-300 active:bg-ink-700">
            <X className="size-4" />
          </button>
        </header>
        {steps && (
          <ol className="flex shrink-0 gap-1.5 px-5 pb-3" aria-label="Pasos">
            {steps.map((t, i) => (
              <li key={t} className="flex-1" aria-current={i === step ? "step" : undefined}>
                <div className={`h-1 rounded-full transition-colors duration-500 ${i <= step! ? "bg-gradient-to-r from-brand-500 to-sun-400" : "bg-ink-800"}`} />
                <span className={`mt-1 block text-[11px] ${i === step ? "text-ink-100" : "text-ink-500"}`}>{t}</span>
              </li>
            ))}
          </ol>
        )}
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>
  );
}

/** Contenido que entra con un leve deslizamiento al cambiar de paso. */
export function Phase({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <div key={id} className="animate-[phase-in_.3s_ease-out] space-y-4">
      {children}
    </div>
  );
}

export function PrimaryButton({ children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...p}
      className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-brand-500 to-sun-400 py-3.5 font-semibold text-ink-950 shadow-[0_8px_24px_-8px_rgba(255,106,77,0.6)] transition active:scale-[0.98] disabled:from-ink-800 disabled:to-ink-800 disabled:text-ink-500 disabled:shadow-none"
    >
      {children}
    </button>
  );
}

export function SecondaryButton({ children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...p}
      className="flex w-full items-center justify-center gap-2 rounded-2xl bg-ink-800 py-3 text-sm font-medium transition active:scale-[0.98] active:bg-ink-700 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

/** Botón grande con selector de archivo. */
export function FileButton({
  label, hint, busy, disabled, multiple, onFiles, className = "aspect-[4/3]",
}: {
  label: string;
  hint?: string;
  busy?: string | null;
  disabled?: boolean;
  multiple?: boolean;
  onFiles: (f: FileList | null) => void;
  className?: string;
}) {
  return (
    <label
      aria-disabled={disabled}
      className={`flex ${className} cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 text-center transition ${
        disabled ? "pointer-events-none border-ink-800 text-ink-600" : "border-ink-700 text-ink-300 active:bg-ink-800"
      }`}
    >
      {busy ? (
        <Loader2 className="size-7 animate-spin text-brand-400" />
      ) : (
        <span className={`grid size-12 place-items-center rounded-2xl ${disabled ? "bg-ink-800" : "bg-brand-500/15 text-brand-300"}`}>
          <ImagePlus className="size-6" />
        </span>
      )}
      <span className="font-medium">{busy ?? label}</span>
      {hint && !busy && <span className="text-xs text-ink-500">{hint}</span>}
      <input
        type="file"
        accept="image/*"
        multiple={multiple}
        disabled={disabled || !!busy}
        className="hidden"
        onChange={(e) => (onFiles(e.target.files), (e.target.value = ""))}
      />
    </label>
  );
}

export function SourceGrid({
  items, max, cols, onAdd, onRemove,
}: { items: Source[]; max: number; cols: string; onAdd: (f: FileList | null) => void; onRemove: (key: string) => void }) {
  return (
    <div className={`grid ${cols} gap-2`}>
      {items.map((s) => (
        <div key={s.key} className="relative aspect-square animate-[phase-in_.3s_ease-out] overflow-hidden rounded-2xl bg-ink-800">
          <img src={s.url} alt="" className="size-full object-cover" />
          {s.state === "checking" && <div className="absolute inset-0 grid place-items-center bg-ink-950/50"><Loader2 className="size-5 animate-spin" /></div>}
          <span
            className={`absolute bottom-1 left-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
              s.state === "ok" ? "bg-emerald-500/90 text-ink-950" : s.state === "noface" ? "bg-rose-500/90" : "hidden"
            }`}
          >
            {s.state === "ok" ? "Cara ✓" : "Sin cara"}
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
        <label className="grid aspect-square cursor-pointer place-items-center rounded-2xl border-2 border-dashed border-ink-700 text-ink-400 active:bg-ink-800">
          <ImagePlus className="size-6" />
          <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => (onAdd(e.target.files), (e.target.value = ""))} />
        </label>
      )}
    </div>
  );
}

/** Escena con un recuadro por cara para elegir cuáles cambiar. */
export function FacePicker({
  poster, width, height, faces, selected, onToggle,
}: { poster: string; width: number; height: number; faces: SceneFace[]; selected: number[]; onToggle: (i: number) => void }) {
  return (
    <div className="relative overflow-hidden rounded-2xl bg-ink-800">
      <img src={poster} alt="Escena" className="block w-full" />
      {faces.map((f, i) => {
        const on = selected.includes(i);
        return (
          <button
            key={i}
            onClick={() => onToggle(i)}
            aria-label={`Cara ${i + 1}`}
            aria-pressed={on}
            className={`absolute rounded-lg border-2 transition ${on ? "border-brand-400 bg-brand-500/20" : "border-white/60 bg-transparent"}`}
            style={{
              left: `${(f.bbox[0] / width) * 100}%`,
              top: `${(f.bbox[1] / height) * 100}%`,
              width: `${((f.bbox[2] - f.bbox[0]) / width) * 100}%`,
              height: `${((f.bbox[3] - f.bbox[1]) / height) * 100}%`,
            }}
          >
            {on && <Check className="absolute -top-2.5 -right-2.5 size-5 rounded-full bg-brand-500 p-0.5 text-ink-950" />}
          </button>
        );
      })}
    </div>
  );
}

export function Choice({ on, onClick, title, desc, disabled }: { on: boolean; onClick: () => void; title: string; desc?: string; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      className={`rounded-2xl border p-3 text-left transition disabled:opacity-40 ${on ? "border-brand-500 bg-brand-500/10" : "border-ink-800 active:bg-ink-800"}`}
    >
      <div className="text-sm font-medium">{title}</div>
      {desc && <div className="text-xs text-ink-400">{desc}</div>}
    </button>
  );
}

export function Toggle({ on, onChange, title, desc }: { on: boolean; onChange: (v: boolean) => void; title: string; desc?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-2.5">
      <span className="min-w-0 flex-1 text-sm">
        {title}
        {desc && <span className="block text-xs text-ink-500">{desc}</span>}
      </span>
      <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden="true"
        className="relative mt-0.5 h-6 w-10 shrink-0 rounded-full bg-ink-700 transition peer-checked:bg-brand-500 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-300 after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-white after:transition peer-checked:after:translate-x-4"
      />
    </label>
  );
}

export function ProgressBar({ p }: { p: Progress }) {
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

/** Imagen de la escena atenuada con la barra de progreso encima. */
export function Working({ poster, progress, onCancel, anim }: { poster?: string; progress: Progress; onCancel: () => void; anim?: boolean }) {
  return (
    <div className="space-y-4">
      <div className="relative overflow-hidden rounded-2xl bg-ink-800">
        {poster ? <img src={poster} alt="" className="block w-full scale-105 opacity-40 blur-sm" /> : <div className="aspect-square" />}
        <div className="absolute inset-0 grid place-items-center">
          <span className="relative grid size-16 place-items-center">
            <span className="absolute inset-0 animate-ping rounded-full bg-brand-500/30" />
            <Loader2 className="size-9 animate-spin text-sun-300" />
          </span>
        </div>
      </div>
      <ProgressBar p={progress} />
      {anim && <p className="text-xs text-ink-500">Mantén la app abierta mientras termina.</p>}
      <SecondaryButton onClick={onCancel}>Cancelar</SecondaryButton>
    </div>
  );
}

/** Resultado listo pero aún oculto: invita a verlo. */
export function Reveal({ url, onShow, label = "Ver escena" }: { url: string; onShow: () => void; label?: string }) {
  return (
    <div className="relative overflow-hidden rounded-2xl bg-ink-800">
      <img src={url} alt="" className="block w-full scale-110 blur-2xl brightness-75" />
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
        <span className="grid size-14 animate-[pop_.5s_cubic-bezier(.2,1.6,.4,1)] place-items-center rounded-full bg-emerald-400 text-ink-950 shadow-lg">
          <Check className="size-7" strokeWidth={3} />
        </span>
        <p className="font-display text-xl font-semibold drop-shadow">¡Tu escena está lista!</p>
        <button
          onClick={onShow}
          className="rounded-full bg-white px-6 py-3 font-semibold text-ink-950 shadow-xl transition active:scale-95"
        >
          {label}
        </button>
      </div>
    </div>
  );
}

/** Resultado con las acciones de descarga y la comparación al mantener presionado. */
export function ResultView({ result, original, note }: { result: Result; original?: string; note?: React.ReactNode }) {
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      {original && !result.generated ? (
        <HoldCompare before={original} after={result.url} />
      ) : (
        <img src={result.url} alt="Resultado" className="block w-full animate-[phase-in_.4s_ease-out] rounded-2xl bg-ink-800" />
      )}
      <p className="text-center text-xs text-ink-500">
        {result.ext.toUpperCase()} · {formatMB(result.blob.size, true)} · listo en {secs(result.ms)} s
      </p>
      <div className={`grid gap-2 ${canShare ? "grid-cols-2" : "grid-cols-1"}`}>
        <PrimaryButton onClick={async () => setNotice(await saveResult(result))}>
          <Download className="size-4" /> Descargar
        </PrimaryButton>
        {canShare && (
          <SecondaryButton onClick={() => shareResult(result)}>
            <Share2 className="size-4" /> Compartir
          </SecondaryButton>
        )}
      </div>
      {notice && <p className="text-center text-xs text-emerald-400">{notice}</p>}
      {note}
    </div>
  );
}

/**
 * Mantén presionado para ver el original. Las dos imágenes están siempre cargadas,
 * una encima de otra, y solo cambia la opacidad: sin parpadeos al soltar. Se
 * bloquean la selección de texto y el menú de "copiar/guardar" del teléfono, que
 * con una pulsación larga aparecían encima.
 */
export function HoldCompare({ before, after }: { before: string; after: string }) {
  const [hold, setHold] = useState(false);
  const noSelect: React.CSSProperties = { userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" };
  return (
    <div
      className="relative animate-[phase-in_.4s_ease-out] overflow-hidden rounded-2xl bg-ink-800 select-none"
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
      aria-label="Resultado; mantén presionado para ver el original"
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
      <span className="pointer-events-none absolute top-2 left-2 rounded-full bg-ink-950/70 px-3 py-1 text-xs backdrop-blur" style={noSelect}>
        {hold ? "Escena original" : "Mantén presionado para ver la original"}
      </span>
    </div>
  );
}
