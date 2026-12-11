import { ArrowRight, Pipette, Palette, RotateCcw, Wand2 } from 'lucide-react';
import type { ColorMatch, Tool } from '../types';
import { deltaE, labToCss } from '../utils/colorMath';
import { Button } from './ui/Button';
import { Section } from './ui/Section';
import { Slider } from './ui/Slider';

interface ColorMatchPanelProps {
  match: ColorMatch;
  tool: Tool;
  hasFace: boolean;
  hasBg: boolean;
  sampleRadius: number;
  onSampleRadius: (v: number) => void;
  onTool: (t: Tool) => void;
  onChange: (m: ColorMatch) => void;
  onGlobal: () => void;
  onReset: () => void;
}

function Swatch({ label, color, active, onClick, disabled, accent }: {
  label: string; color: string; active: boolean; onClick: () => void; disabled?: boolean; accent: string;
}) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className={`flex flex-1 flex-col items-center gap-1 rounded-md border p-2 text-[11px] transition-colors disabled:opacity-40 ${
        active ? 'border-sky-500 bg-sky-500/10 text-sky-200' : 'border-white/10 bg-neutral-800/60 text-neutral-300 hover:border-white/25'
      }`}
    >
      <span
        className="checker-bg h-9 w-full rounded border border-white/10"
        style={{ boxShadow: `inset 0 0 0 100px ${color}` }}
      />
      <span className="flex items-center gap-1">
        <Pipette size={11} className={accent} />
        {label}
      </span>
    </button>
  );
}

/**
 * Igualación de piel: el usuario toma una muestra de piel del FONDO y otra del
 * ROSTRO; se calcula la transferencia de Reinhard en CIE Lab entre ambas.
 */
export function ColorMatchPanel(p: ColorMatchPanelProps) {
  const m = p.match;
  const ready = !!(m.source && m.target);
  const dE = ready ? deltaE(m.source!, m.target!) : null;
  return (
    <Section
      title="Igualación de piel"
      icon={<Palette size={13} />}
      actions={
        <button className="icon-btn" title="Quitar igualación" onClick={p.onReset}>
          <RotateCcw size={13} />
        </button>
      }
    >
      <div className="flex items-center gap-1.5">
        <Swatch
          label="Piel fondo (I)"
          color={labToCss(m.target)}
          active={p.tool === 'pickBg'}
          disabled={!p.hasBg}
          onClick={() => p.onTool('pickBg')}
          accent="text-amber-400"
        />
        <ArrowRight size={14} className="shrink-0 rotate-180 text-neutral-500" />
        <Swatch
          label="Piel rostro (O)"
          color={labToCss(m.source)}
          active={p.tool === 'pickFace'}
          disabled={!p.hasFace}
          onClick={() => p.onTool('pickFace')}
          accent="text-violet-400"
        />
      </div>
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-neutral-500">
          {ready
            ? `Modo: ${m.mode === 'global' ? 'Reinhard global' : 'muestras'}`
            : 'Toma una muestra en cada foto (zonas iluminadas de mejilla o frente).'}
        </span>
        {dE !== null && (
          <span className={`tabular-nums ${dE > 10 ? 'text-amber-400' : 'text-emerald-400'}`} title="Diferencia de color perceptual (CIE76)">
            ΔE {dE.toFixed(1)}
          </span>
        )}
      </div>
      <Slider label="Tamaño de muestra px" value={p.sampleRadius} min={2} max={40} defaultValue={8} onChange={p.onSampleRadius} />
      <Button className="w-full" icon={<Wand2 size={14} />} disabled={!p.hasFace || !p.hasBg} onClick={p.onGlobal}>
        Igualar automáticamente (toda la zona)
      </Button>
      <label className="flex items-center gap-2 text-xs text-neutral-300">
        <input
          type="checkbox"
          className="accent-sky-500"
          checked={m.enabled}
          disabled={!ready}
          onChange={(e) => p.onChange({ ...m, enabled: e.target.checked })}
        />
        Aplicar igualación
      </label>
      <Slider
        label="Intensidad %"
        value={m.strength}
        min={0}
        max={100}
        defaultValue={100}
        disabled={!ready || !m.enabled}
        onChange={(v) => p.onChange({ ...m, strength: v })}
      />
    </Section>
  );
}
