import { Blend, RotateCcw, SlidersHorizontal, Sparkle } from 'lucide-react';
import type { Adjustments, BlendMode } from '../types';
import { DEFAULT_ADJUSTMENTS } from '../types';
import { Section } from './ui/Section';
import { Slider } from './ui/Slider';

interface AdjustmentsPanelProps {
  value: Adjustments;
  disabled: boolean;
  onChange: (a: Adjustments) => void;
}

const BLEND_MODES: { id: BlendMode; label: string }[] = [
  { id: 'source-over', label: 'Normal' },
  { id: 'luminosity', label: 'Luminosidad' },
  { id: 'soft-light', label: 'Luz suave' },
  { id: 'color', label: 'Color' },
  { id: 'overlay', label: 'Superponer' },
  { id: 'multiply', label: 'Multiplicar' },
];

const TEMP_TRACK = 'linear-gradient(to right, #3b82f6, #d4d4d8 50%, #f59e0b)';
const TINT_TRACK = 'linear-gradient(to right, #22c55e, #d4d4d8 50%, #d946ef)';
const SAT_TRACK = 'linear-gradient(to right, #71717a, #e11d48)';

export function AdjustmentsPanel({ value: a, disabled, onChange }: AdjustmentsPanelProps) {
  const set = <K extends keyof Adjustments>(k: K) => (v: Adjustments[K]) => onChange({ ...a, [k]: v });
  return (
    <>
      <Section
        title="Ajustes del rostro"
        icon={<SlidersHorizontal size={13} />}
        actions={
          <button
            className="icon-btn"
            title="Restablecer ajustes"
            onClick={() =>
              onChange({ ...DEFAULT_ADJUSTMENTS, grain: a.grain, grainSize: a.grainSize, opacity: a.opacity, blendMode: a.blendMode })
            }
          >
            <RotateCcw size={13} />
          </button>
        }
      >
        <Slider label="Exposición EV" value={a.exposure} min={-2} max={2} step={0.01} defaultValue={0} disabled={disabled} onChange={set('exposure')} />
        <Slider label="Brillo" value={a.brightness} min={-100} max={100} defaultValue={0} disabled={disabled} onChange={set('brightness')} />
        <Slider label="Contraste" value={a.contrast} min={-100} max={100} defaultValue={0} disabled={disabled} onChange={set('contrast')} />
        <Slider label="Temperatura (frío ↔ cálido)" value={a.temperature} min={-100} max={100} defaultValue={0} track={TEMP_TRACK} disabled={disabled} onChange={set('temperature')} />
        <Slider label="Tinte (verde ↔ magenta)" value={a.tint} min={-100} max={100} defaultValue={0} track={TINT_TRACK} disabled={disabled} onChange={set('tint')} />
        <Slider label="Saturación" value={a.saturation} min={-100} max={100} defaultValue={0} track={SAT_TRACK} disabled={disabled} onChange={set('saturation')} />
      </Section>
      <Section title="Grano / ruido" icon={<Sparkle size={13} />}>
        <Slider label="Cantidad" value={a.grain} min={0} max={100} defaultValue={0} disabled={disabled} onChange={set('grain')} />
        <Slider label="Tamaño (px del fondo)" value={a.grainSize} min={1} max={4} step={0.1} defaultValue={1} disabled={disabled} onChange={set('grainSize')} />
        <p className="text-[11px] leading-snug text-neutral-500">
          Añade ruido de luminancia para igualar la textura de fotos antiguas, con poca luz o comprimidas.
        </p>
      </Section>
      <Section title="Fusión" icon={<Blend size={13} />}>
        <label className="block space-y-1 text-[11px] text-neutral-400">
          <span>Modo de fusión</span>
          <select
            className="w-full rounded-md border border-white/10 bg-neutral-800 px-2 py-1.5 text-xs text-neutral-200 outline-none"
            value={a.blendMode}
            disabled={disabled}
            onChange={(e) => set('blendMode')(e.target.value as BlendMode)}
          >
            {BLEND_MODES.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
        <Slider label="Opacidad %" value={a.opacity} min={0} max={100} defaultValue={100} disabled={disabled} onChange={set('opacity')} />
      </Section>
    </>
  );
}
