import { Crosshair, FlipHorizontal2, ImagePlus, Loader2, Plus, RotateCcw, ScanEye, Sparkles, X } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import type { SourcePhoto, Transform } from '../types';
import { Button } from './ui/Button';
import { Section } from './ui/Section';
import { Slider } from './ui/Slider';

/** Envuelve un input de archivo oculto (admite varias fotos y arrastrar y soltar). */
export function ImagePicker({
  multiple,
  onFiles,
  children,
  className = '',
  title,
}: {
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      role="button"
      tabIndex={0}
      title={title}
      className={className}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
        if (files.length) onFiles(multiple ? files : files.slice(0, 1));
      }}
    >
      {children}
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple={multiple}
        className="hidden"
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          if (files.length) onFiles(files);
          e.target.value = '';
        }}
      />
    </div>
  );
}

interface PhotosPanelProps {
  bgUrl: string | null;
  bgName: string | null;
  onBgFile: (f: File) => void;
  sources: SourcePhoto[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onAddFiles: (files: File[]) => void;
  onBest: () => void;
  bestBusy: boolean;
  transform: Transform;
  transformDisabled: boolean;
  onTransform: (t: Transform) => void;
  onCenter: () => void;
  onAutoAlign: () => void;
  aligning: boolean;
  /** sección de adaptación de forma, entre la galería y la posición */
  shape?: ReactNode;
  /** tarjeta del modelo 3D, tras la galería */
  model?: ReactNode;
  /** con el modelo 3D no se elige una sola foto */
  modelMode?: boolean;
}

export function PhotosPanel(p: PhotosPanelProps) {
  const t = p.transform;
  const ranked = p.sources.some((s) => s.score !== null);
  return (
    <>

      <Section title={`Tus fotos${p.sources.length ? ` · ${p.sources.length}` : ''}`}>
        <div className="grid grid-cols-4 gap-2">
          {p.sources.map((s) => (
            <div key={s.id} className="relative">
              <button
                onClick={() => p.onSelect(s.id)}
                className={`relative block aspect-square w-full overflow-hidden rounded-lg bg-zinc-800 transition ${
                  s.id === p.activeId ? 'ring-2 ring-sky-400 ring-offset-2 ring-offset-zinc-900' : 'opacity-70 hover:opacity-100'
                }`}
                title={s.name}
              >
                <img src={s.url} alt="" className={`h-full w-full object-cover ${s.mirror ? '-scale-x-100' : ''}`} />
                {s.detect === 'loading' && (
                  <span className="absolute inset-0 flex items-center justify-center bg-black/40">
                    <Loader2 size={16} className="animate-spin text-white" />
                  </span>
                )}
                {s.score !== null && (
                  <span
                    className={`absolute bottom-1 left-1 rounded px-1 text-[10px] font-semibold tabular-nums ${
                      s.score >= 70 ? 'bg-emerald-500/90 text-white' : s.score >= 45 ? 'bg-amber-500/90 text-white' : 'bg-zinc-700/90 text-zinc-200'
                    }`}
                  >
                    {s.score}%
                  </span>
                )}
                {s.detect === 'error' && <span className="absolute bottom-1 left-1 rounded bg-zinc-900/80 px-1 text-[10px] text-amber-300">manual</span>}
              </button>
              <button
                onClick={() => p.onRemove(s.id)}
                className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-zinc-700 text-zinc-200 shadow ring-2 ring-zinc-900 hover:bg-red-500"
                title="Quitar foto"
              >
                <X size={11} />
              </button>
            </div>
          ))}
          <ImagePicker
            multiple
            onFiles={p.onAddFiles}
            title="Añadir fotos (puedes elegir varias)"
            className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-white/15 text-zinc-500 transition-colors hover:border-sky-400/60 hover:text-sky-300"
          >
            <Plus size={18} />
            <span className="text-[10px]">Añadir</span>
          </ImagePicker>
        </div>
        {p.sources.length > 1 && !p.modelMode && (
          <Button variant="primary" className="w-full" icon={p.bestBusy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} disabled={!p.bgUrl || p.bestBusy} onClick={p.onBest}>
            {p.bestBusy ? 'Comparando fotos…' : 'Elegir la foto que mejor encaja'}
          </Button>
        )}
        <p className="text-xs leading-relaxed text-zinc-500">
          {p.modelMode
            ? 'Cuantas más fotos y ángulos distintos, más completo y fiel será tu modelo.'
            : p.sources.length > 1
            ? ranked
              ? 'El % indica cuánto se parecen la pose y la luz a la cara de la escena.'
              : 'Compara la pose y la luz de cada foto con la cara de la escena.'
            : 'Sube varias fotos tuyas (distintos ángulos y luces) para conseguir el montaje más natural.'}
        </p>
      </Section>

      {p.model}

      <Section title="Escena">
        <ImagePicker
          onFiles={(f) => p.onBgFile(f[0])}
          className="group flex cursor-pointer items-center gap-3 rounded-xl bg-white/[0.04] p-2 transition-colors hover:bg-white/[0.07]"
        >
          <div className="flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 text-zinc-500">
            {p.bgUrl ? <img src={p.bgUrl} alt="" className="h-full w-full object-cover" /> : <ImagePlus size={18} />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm text-zinc-200">{p.bgName ?? 'Elegir foto de la escena'}</div>
            <div className="text-xs text-zinc-500">{p.bgUrl ? 'Toca para cambiarla' : 'Donde se pondrá la cara'}</div>
          </div>
        </ImagePicker>
      </Section>

      {p.shape}

      <Section title="Posición">
        <Button className="w-full" icon={p.aligning ? <Loader2 size={14} className="animate-spin" /> : <ScanEye size={14} />} disabled={p.transformDisabled || p.aligning} onClick={p.onAutoAlign}>
          {p.aligning ? 'Buscando la cara…' : p.modelMode ? 'Volver a detectar la cara de la escena' : 'Alinear con la cara más cercana'}
        </Button>
        <Slider label="Tamaño" unit="%" value={t.scale * 100} min={2} max={400} step={0.5} defaultValue={100} disabled={p.transformDisabled} onChange={(v) => p.onTransform({ ...t, scale: v / 100 })} />
        <Slider label="Giro" unit="°" value={t.rotation} min={-180} max={180} step={0.5} defaultValue={0} disabled={p.transformDisabled} onChange={(v) => p.onTransform({ ...t, rotation: v })} />
        <div className="grid grid-cols-3 gap-2">
          <Button variant={t.flipX ? 'active' : 'default'} icon={<FlipHorizontal2 size={14} />} disabled={p.transformDisabled} onClick={() => p.onTransform({ ...t, flipX: !t.flipX })} title="Voltear (H)">
            Espejo
          </Button>
          <Button icon={<Crosshair size={14} />} disabled={p.transformDisabled} onClick={p.onCenter}>
            Centrar
          </Button>
          <Button icon={<RotateCcw size={14} />} disabled={p.transformDisabled} onClick={() => p.onTransform({ ...t, rotation: 0 })}>
            0°
          </Button>
        </div>
        <p className="text-xs leading-relaxed text-zinc-500">
          <span className="sm:hidden">Arrastra con un dedo para mover; con dos dedos escala y gira.</span>
          <span className="hidden sm:inline">Arrastra para mover · esquinas = tamaño · círculo = giro · rueda = tamaño · flechas = ajuste fino.</span>
        </p>
      </Section>
    </>
  );
}
