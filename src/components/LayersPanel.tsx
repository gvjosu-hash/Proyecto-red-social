import { Crosshair, FlipHorizontal2, ImagePlus, Layers, Move3d, RotateCcw, ScanEye, User } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import type { Transform } from '../types';
import { Button } from './ui/Button';
import { Section } from './ui/Section';
import { Slider } from './ui/Slider';

interface SlotProps {
  label: string;
  hint: string;
  icon: ReactNode;
  thumb: string | null;
  name: string | null;
  onFile: (f: File) => void;
}

export function ImageSlot({ label, hint, icon, thumb, name, onFile }: SlotProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      className="flex items-center gap-2 rounded-md border border-white/10 bg-neutral-800/60 p-2 hover:border-sky-500/50"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f) onFile(f);
      }}
    >
      <button
        className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded bg-neutral-900 text-neutral-500"
        onClick={() => input.current?.click()}
        title={`Subir ${label.toLowerCase()}`}
      >
        {thumb ? <img src={thumb} alt="" className="h-full w-full object-cover" /> : icon}
      </button>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-neutral-200">{label}</div>
        <div className="truncate text-[11px] text-neutral-500">{name ?? hint}</div>
      </div>
      <Button variant="ghost" icon={<ImagePlus size={15} />} onClick={() => input.current?.click()} title="Subir / reemplazar" />
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
    </div>
  );
}

interface LayersPanelProps {
  bgThumb: string | null;
  bgName: string | null;
  srcThumb: string | null;
  srcName: string | null;
  onBgFile: (f: File) => void;
  onSrcFile: (f: File) => void;
}

export function LayersPanel(p: LayersPanelProps) {
  return (
    <Section title="Capas" icon={<Layers size={13} />}>
      <ImageSlot
        label="Capa 2 · Rostro"
        hint="Foto de donde se extrae la cara"
        icon={<User size={18} />}
        thumb={p.srcThumb}
        name={p.srcName}
        onFile={p.onSrcFile}
      />
      <ImageSlot
        label="Capa 1 · Fondo / Escena"
        hint="Foto destino (define la resolución final)"
        icon={<ImagePlus size={18} />}
        thumb={p.bgThumb}
        name={p.bgName}
        onFile={p.onBgFile}
      />
    </Section>
  );
}

interface TransformPanelProps {
  transform: Transform;
  disabled: boolean;
  onChange: (t: Transform) => void;
  onCenter: () => void;
  onAutoAlign: () => void;
  aligning: boolean;
}

export function TransformPanel({ transform: t, disabled, onChange, onCenter, onAutoAlign, aligning }: TransformPanelProps) {
  return (
    <Section title="Transformación" icon={<Move3d size={13} />}>
      <Slider
        label="Escala %"
        value={t.scale * 100}
        min={2}
        max={400}
        step={0.5}
        defaultValue={100}
        disabled={disabled}
        onChange={(v) => onChange({ ...t, scale: v / 100 })}
      />
      <Slider
        label="Rotación °"
        value={t.rotation}
        min={-180}
        max={180}
        step={0.5}
        defaultValue={0}
        disabled={disabled}
        onChange={(v) => onChange({ ...t, rotation: v })}
      />
      <div className="grid grid-cols-3 gap-1.5">
        <Button
          variant={t.flipX ? 'active' : 'default'}
          icon={<FlipHorizontal2 size={14} />}
          disabled={disabled}
          onClick={() => onChange({ ...t, flipX: !t.flipX })}
          title="Voltear horizontalmente (H)"
        >
          Espejo
        </Button>
        <Button icon={<Crosshair size={14} />} disabled={disabled} onClick={onCenter} title="Centrar en el lienzo">
          Centrar
        </Button>
        <Button
          icon={<RotateCcw size={14} />}
          disabled={disabled}
          onClick={() => onChange({ ...t, rotation: 0 })}
          title="Rotación a 0°"
        >
          0°
        </Button>
      </div>
      <Button className="w-full" icon={<ScanEye size={14} />} disabled={disabled || aligning} onClick={onAutoAlign}>
        {aligning ? 'Detectando caras…' : 'Auto-alinear con la cara más cercana'}
      </Button>
      <p className="text-[11px] leading-snug text-neutral-500">
        Para auto-alinear, coloca el rostro aproximadamente sobre la cara destino. Arrastra para mover, esquinas para escalar, círculo superior para rotar (Mayús = pasos de 15°). Rueda = escala,
        Mayús+rueda = rotación. Flechas mueven (Mayús ×10), <kbd>+</kbd>/<kbd>−</kbd> escalan, <kbd>,</kbd>/<kbd>.</kbd> rotan.
      </p>
    </Section>
  );
}
