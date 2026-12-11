import { ArrowLeft, Pipette, RotateCcw, Wand2 } from 'lucide-react';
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

function Swatch({ label, color, active, onClick, disabled, dot }: {
  label: string; color: string; active: boolean; onClick: () => void; disabled?: boolean; dot: string;
}) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className={`flex flex-1 items-center gap-2 rounded-xl p-2 text-left text-xs transition-colors disabled:opacity-35 ${
        active ? 'bg-sky-500/15 text-sky-200 ring-1 ring-inset ring-sky-400/40' : 'bg-white/[0.04] text-zinc-300 hover:bg-white/[0.07]'
      }`}
    >
      <span className="checker-bg h-8 w-8 shrink-0 rounded-lg ring-1 ring-white/10" style={{ boxShadow: `inset 0 0 0 100px ${color}` }} />
      <span className="leading-tight">
        <span className="flex items-center gap-1">
          <Pipette size={11} className={dot} />
          {label}
        </span>
        <span className="text-[10px] text-zinc-500">{active ? 'Toca la piel…' : 'Muestrear'}</span>
      </span>
    </button>
  );
}

/**
 * Igualación de piel: transferencia de Reinhard en CIE Lab entre la piel del
 * rostro y la de la escena (automática con toda la zona, o con dos muestras).
 */
export function ColorMatchPanel(p: ColorMatchPanelProps) {
  const m = p.match;
  const ready = !!(m.source && m.target);
  const dE = ready ? deltaE(m.source!, m.target!) : null;
  return (
    <>
      <Section
        title="Tono de piel"
        actions={
          ready && (
            <button className="icon-btn" title="Quitar igualación" onClick={p.onReset}>
              <RotateCcw size={13} />
            </button>
          )
        }
      >
        <Button variant="primary" className="w-full" icon={<Wand2 size={14} />} disabled={!p.hasFace || !p.hasBg} onClick={p.onGlobal}>
          Igualar tono automáticamente
        </Button>
        {ready && (
          <>
            <div className="flex items-center justify-between text-xs">
              <label className="flex items-center gap-2 text-zinc-300">
                <input type="checkbox" className="h-4 w-4 accent-sky-500" checked={m.enabled} onChange={(e) => p.onChange({ ...m, enabled: e.target.checked })} />
                Aplicar ({m.mode === 'global' ? 'automático' : 'muestras'})
              </label>
              {dE !== null && (
                <span className={`tabular-nums ${dE > 10 ? 'text-amber-300' : 'text-emerald-300'}`} title="Diferencia de color perceptual antes de igualar (CIE76)">
                  ΔE {dE.toFixed(1)}
                </span>
              )}
            </div>
            <Slider label="Intensidad" unit="%" value={m.strength} min={0} max={100} defaultValue={100} disabled={!m.enabled} onChange={(v) => p.onChange({ ...m, strength: v })} />
          </>
        )}
      </Section>
      <Section title="Con muestras (más preciso)">
        <div className="flex items-center gap-2">
          <Swatch label="Rostro" color={labToCss(m.mode === 'patch' ? m.source : null)} active={p.tool === 'pickFace'} disabled={!p.hasFace} onClick={() => p.onTool('pickFace')} dot="text-violet-400" />
          <ArrowLeft size={14} className="hidden shrink-0 text-zinc-600 sm:block" />
          <Swatch label="Escena" color={labToCss(m.mode === 'patch' ? m.target : null)} active={p.tool === 'pickBg'} disabled={!p.hasBg} onClick={() => p.onTool('pickBg')} dot="text-amber-400" />
        </div>
        <Slider label="Tamaño de la muestra" unit="px" value={p.sampleRadius} min={2} max={40} defaultValue={8} onChange={p.onSampleRadius} />
        <p className="text-xs leading-relaxed text-zinc-500">Toca una zona iluminada de mejilla o frente en el rostro y la misma zona en la escena.</p>
      </Section>
    </>
  );
}
