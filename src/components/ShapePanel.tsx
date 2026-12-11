import { Loader2, ScanFace } from 'lucide-react';
import type { WarpSettings } from '../types';
import { Button } from './ui/Button';
import { Section } from './ui/Section';
import { Slider } from './ui/Slider';

interface ShapePanelProps {
  warp: WarpSettings;
  onChange: (w: WarpSettings) => void;
  /** se encontró la cara de la escena */
  hasScene: boolean;
  /** tu foto activa tiene puntos faciales */
  hasSource: boolean;
  onDetectScene: () => void;
  detecting: boolean;
  showOutline: boolean;
  onShowOutline: (v: boolean) => void;
  disabled: boolean;
}

/** Adaptar tu rostro a la forma de la cara de la escena. */
export function ShapePanel(p: ShapePanelProps) {
  const w = p.warp;
  const ready = p.hasScene && p.hasSource;
  return (
    <Section
      title="Adaptar a la forma de la escena"
      actions={
        <label className="relative inline-flex cursor-pointer items-center" title="Activar/desactivar">
          <input
            type="checkbox"
            className="peer sr-only"
            checked={w.enabled}
            disabled={p.disabled}
            onChange={(e) => p.onChange({ ...w, enabled: e.target.checked })}
          />
          <span className="h-5 w-9 rounded-full bg-zinc-700 transition-colors peer-checked:bg-sky-500 peer-disabled:opacity-40" />
          <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform peer-checked:translate-x-4" />
        </label>
      }
    >
      {!p.hasScene ? (
        <>
          <p className="text-xs leading-relaxed text-zinc-500">
            Detecta la cara de la escena para que tu rostro tome su forma: contorno, mandíbula, mejillas y posición de los rasgos.
          </p>
          <Button className="w-full" icon={p.detecting ? <Loader2 size={14} className="animate-spin" /> : <ScanFace size={14} />} disabled={p.disabled || p.detecting} onClick={p.onDetectScene}>
            {p.detecting ? 'Buscando la cara…' : 'Detectar la cara de la escena'}
          </Button>
        </>
      ) : !p.hasSource ? (
        <p className="text-xs leading-relaxed text-amber-300/90">No se detectaron los puntos de tu cara en esta foto: la forma no se puede adaptar.</p>
      ) : (
        <p className="text-xs leading-relaxed text-emerald-300/90">
          Forma de la escena detectada{w.enabled ? ': tu rostro se adapta a ella.' : '.'}
        </p>
      )}
      <Slider
        label="Contorno de la cara"
        unit="%"
        value={w.contour}
        min={0}
        max={100}
        defaultValue={100}
        disabled={!ready || !w.enabled}
        onChange={(v) => p.onChange({ ...w, contour: v })}
      />
      <Slider
        label="Rasgos (ojos, nariz, boca)"
        unit="%"
        value={w.features}
        min={0}
        max={100}
        defaultValue={35}
        disabled={!ready || !w.enabled}
        onChange={(v) => p.onChange({ ...w, features: v })}
      />
      {p.hasScene && (
        <label className="flex items-center gap-2 text-xs text-zinc-400">
          <input type="checkbox" className="h-4 w-4 accent-amber-400" checked={p.showOutline} onChange={(e) => p.onShowOutline(e.target.checked)} />
          Ver el contorno de la cara de la escena
        </label>
      )}
      <p className="text-xs leading-relaxed text-zinc-500">
        Con los rasgos al máximo te pareces más a la persona de la escena; bájalos para conservar tus facciones.
      </p>
    </Section>
  );
}
