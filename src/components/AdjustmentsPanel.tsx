import { RotateCcw } from 'lucide-react';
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
      <Section title="Integración con la escena">
        <Slider label="Fundir bordes" unit="%" value={a.harmonize} min={0} max={100} defaultValue={DEFAULT_ADJUSTMENTS.harmonize} disabled={disabled} onChange={set('harmonize')} />
        <Slider label="Suavizar detalle" unit="%" value={a.soften} min={0} max={100} defaultValue={0} disabled={disabled} onChange={set('soften')} />
        <p className="text-xs leading-relaxed text-zinc-500">
          <b className="font-medium text-zinc-400">Fundir bordes</b> adapta la luz y el color del contorno de tu cara a la escena y lo
          desvanece hacia el centro, sin tocar tus rasgos. <b className="font-medium text-zinc-400">Suavizar detalle</b> iguala la nitidez si
          la escena está algo borrosa.
        </p>
      </Section>
      <Section
        title="Luz y color"
        actions={
          <button
            className="icon-btn"
            title="Restablecer ajustes"
            onClick={() =>
              onChange({ ...DEFAULT_ADJUSTMENTS, grain: a.grain, grainSize: a.grainSize, opacity: a.opacity, blendMode: a.blendMode, harmonize: a.harmonize, soften: a.soften })
            }
          >
            <RotateCcw size={13} />
          </button>
        }
      >
        <Slider label="Exposición" unit="EV" value={a.exposure} min={-2} max={2} step={0.01} defaultValue={0} disabled={disabled} onChange={set('exposure')} />
        <Slider label="Brillo" value={a.brightness} min={-100} max={100} defaultValue={0} disabled={disabled} onChange={set('brightness')} />
        <Slider label="Contraste" value={a.contrast} min={-100} max={100} defaultValue={0} disabled={disabled} onChange={set('contrast')} />
        <Slider label="Temperatura" value={a.temperature} min={-100} max={100} defaultValue={0} track={TEMP_TRACK} disabled={disabled} onChange={set('temperature')} />
        <Slider label="Tinte" value={a.tint} min={-100} max={100} defaultValue={0} track={TINT_TRACK} disabled={disabled} onChange={set('tint')} />
        <Slider label="Saturación" value={a.saturation} min={-100} max={100} defaultValue={0} track={SAT_TRACK} disabled={disabled} onChange={set('saturation')} />
      </Section>
      <Section title="Textura">
        <Slider label="Grano" value={a.grain} min={0} max={100} defaultValue={0} disabled={disabled} onChange={set('grain')} />
        <Slider label="Tamaño del grano" unit="px" value={a.grainSize} min={1} max={4} step={0.1} defaultValue={1} disabled={disabled} onChange={set('grainSize')} />
        <p className="text-xs leading-relaxed text-zinc-500">Imita el ruido de fotos antiguas, nocturnas o comprimidas.</p>
      </Section>
      <Section title="Fusión">
        <label className="block space-y-1.5 text-xs text-zinc-400">
          <span>Modo de fusión</span>
          <select
            className="w-full rounded-lg bg-white/[0.06] px-3 py-2 text-xs text-zinc-200 outline-none"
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
        <Slider label="Opacidad" unit="%" value={a.opacity} min={0} max={100} defaultValue={100} disabled={disabled} onChange={set('opacity')} />
      </Section>
    </>
  );
}
