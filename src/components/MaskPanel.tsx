import { Circle, Lasso, Loader2, Sparkles } from 'lucide-react';
import type { DetectState, MaskSettings, PrecisionSettings } from '../types';
import { Button } from './ui/Button';
import { Section } from './ui/Section';
import { Slider } from './ui/Slider';

export type DetectStatus = { state: DetectState; message?: string };

interface MaskPanelProps {
  mask: MaskSettings | null;
  onFeather: (v: number) => void;
  onKind: (kind: 'ellipse' | 'polygon') => void;
  onEllipse: (patch: Partial<{ rx: number; ry: number; rotation: number }>) => void;
  onDetect: () => void;
  detect: DetectStatus;
  autoMargin: number;
  onAutoMargin: (v: number) => void;
  hasAuto: boolean;
  maxFeather: number;
  precision: PrecisionSettings;
  onPrecision: (p: PrecisionSettings) => void;
  /** estado de la segmentación de tu foto */
  segState: DetectState;
  sceneSegReady: boolean;
  hasScene: boolean;
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="h-5 w-9 rounded-full bg-zinc-700 transition-colors peer-checked:bg-gradient-to-r peer-checked:from-sky-500 peer-checked:to-glow" />
        <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform peer-checked:translate-x-4" />
      </span>
      <span className="text-xs leading-snug">
        <span className="block text-zinc-200">{label}</span>
        <span className="text-zinc-500">{hint}</span>
      </span>
    </label>
  );
}

export function MaskPanel(p: MaskPanelProps) {
  const shape = p.mask?.shape;
  const disabled = !p.mask;
  const loading = p.detect.state === 'loading';
  return (
    <>
      <Section title="Recorte automático">
        <Button variant="primary" className="w-full" disabled={disabled || loading} onClick={p.onDetect} icon={loading ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}>
          {loading ? 'Detectando rostro…' : 'Detectar el contorno de la cara'}
        </Button>
        {p.detect.message && (
          <p className={`text-xs leading-relaxed ${p.detect.state === 'error' ? 'text-amber-300/90' : 'text-emerald-300/90'}`}>{p.detect.message}</p>
        )}
        {p.hasAuto && shape?.kind === 'polygon' && (
          <Slider label="Margen del contorno" unit="%" value={p.autoMargin} min={-25} max={30} defaultValue={-4} onChange={p.onAutoMargin} />
        )}
      </Section>
      <Section title="Precisión (pelo y fondo)">
        <p className={`flex items-center gap-1.5 text-xs ${p.segState === 'error' ? 'text-amber-300/90' : p.segState === 'done' ? 'text-emerald-300/90' : 'text-zinc-500'}`}>
          {p.segState === 'loading' && <Loader2 size={12} className="animate-spin" />}
          {p.segState === 'loading'
            ? 'Analizando pelo y fondo de tu foto…'
            : p.segState === 'done'
              ? 'Pelo y fondo de tu foto detectados.'
              : p.segState === 'error'
                ? 'No se pudo analizar el pelo de esta foto.'
                : 'Se analizará al detectar la cara.'}
        </p>
        <Toggle
          label="Quitar mi pelo de la frente"
          hint="El flequillo y las sienes de tu foto no se pegan. La barba se conserva."
          checked={p.precision.hair}
          onChange={(v) => p.onPrecision({ ...p.precision, hair: v })}
        />
        <Toggle
          label="Quitar el fondo de los bordes"
          hint="Evita que se cuele lo que hay detrás de tu cara."
          checked={p.precision.background}
          onChange={(v) => p.onPrecision({ ...p.precision, background: v })}
        />
        <Toggle
          label="Respetar el pelo de la escena"
          hint={p.hasScene ? (p.sceneSegReady ? 'Su flequillo queda por delante de tu cara.' : 'Analizando el pelo de la escena…') : 'Se activa al detectar la cara de la escena.'}
          checked={p.precision.sceneHair}
          onChange={(v) => p.onPrecision({ ...p.precision, sceneHair: v })}
        />
      </Section>
      <Section title="Forma y borde">
        <div className="grid grid-cols-2 gap-2">
          <Button variant={shape?.kind === 'ellipse' ? 'active' : 'default'} disabled={disabled} icon={<Circle size={14} />} onClick={() => p.onKind('ellipse')}>
            Óvalo
          </Button>
          <Button variant={shape?.kind === 'polygon' ? 'active' : 'default'} disabled={disabled} icon={<Lasso size={14} />} onClick={() => p.onKind('polygon')}>
            Lazo
          </Button>
        </div>
        <Slider label="Difuminado del borde" unit="px" value={p.mask?.feather ?? 0} min={0} max={p.maxFeather} defaultValue={Math.round(p.maxFeather / 6)} disabled={disabled} onChange={p.onFeather} />
        {shape?.kind === 'ellipse' && (
          <>
            <Slider label="Ancho" value={shape.rx} min={4} max={Math.max(shape.rx * 2, 200)} onChange={(v) => p.onEllipse({ rx: v })} />
            <Slider label="Alto" value={shape.ry} min={4} max={Math.max(shape.ry * 2, 200)} onChange={(v) => p.onEllipse({ ry: v })} />
            <Slider label="Inclinación" unit="°" value={shape.rotation} min={-90} max={90} defaultValue={0} onChange={(v) => p.onEllipse({ rotation: v })} />
          </>
        )}
        <p className="text-xs leading-relaxed text-zinc-500">
          {shape?.kind === 'polygon'
            ? 'Arrastra para dibujar un contorno nuevo o toca punto a punto (toca el primer punto para cerrar). Arrastra los puntos para afinar.'
            : 'Arrastra el óvalo para moverlo y los tiradores para cambiar su tamaño o inclinación.'}
        </p>
      </Section>
    </>
  );
}
