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
        <Slider label="Luz de la escena" unit="%" value={a.shade} min={0} max={100} defaultValue={DEFAULT_ADJUSTMENTS.shade} disabled={disabled} onChange={set('shade')} />
        <Slider label="Fundir bordes" unit="%" value={a.harmonize} min={0} max={100} defaultValue={DEFAULT_ADJUSTMENTS.harmonize} disabled={disabled} onChange={set('harmonize')} />
        <div className="space-y-1.5">
          <Slider
            label="Igualar nitidez"
            unit="%"
            value={a.soften}
            min={0}
            max={100}
            disabled={disabled}
            onChange={(v) => onChange({ ...a, soften: v, softenAuto: false })}
          />
          <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-400">
            <input
              type="checkbox"
              className="accent-sky-500"
              checked={a.softenAuto}
              disabled={disabled}
              onChange={(e) => onChange({ ...a, softenAuto: e.target.checked })}
            />
            Automática (según la textura de la escena)
          </label>
        </div>
        <p className="text-xs leading-relaxed text-zinc-500">
          <b className="font-medium text-zinc-400">Luz de la escena</b> pasa a tu cara las luces y sombras de la persona original sin
          borrar tus rasgos. <b className="font-medium text-zinc-400">Fundir bordes</b> une el contorno con la piel de alrededor.
          <b className="font-medium text-zinc-400"> Igualar nitidez</b> da a tu piel la misma textura que la foto.
        </p>
      </Section>
      <Section
        title="Luz y color"
        actions={
          <button
            className="icon-btn"
            title="Restablecer ajustes"
            onClick={() =>
              onChange({ ...DEFAULT_ADJUSTMENTS, grain: a.grain, grainSize: a.grainSize, opacity: a.opacity, blendMode: a.blendMode, harmonize: a.harmonize, soften: a.soften, softenAuto: a.softenAuto, shade: a.shade })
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
