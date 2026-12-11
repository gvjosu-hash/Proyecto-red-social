import { Box, Loader2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { FaceModel } from '../utils/faceModel';
import { Section } from './ui/Section';
import { Slider } from './ui/Slider';

export type ModelState = 'idle' | 'building' | 'ready' | 'error';

interface ModelCardProps {
  model: FaceModel | null;
  state: ModelState;
  progress: [number, number] | null;
  photos: number;
  enabled: boolean;
  onEnabled: (v: boolean) => void;
  /** el modelo ya está puesto sobre la cara de la escena */
  applied: boolean;
  /** 0..100: conservar tus proporciones (100) o adoptar las de la escena (0) */
  fidelity: number;
  onFidelity: (v: number) => void;
}

/** Estado del modelo 3D de tu cara (escaneo de tus fotos). */
export function ModelCard({ model, state, progress, photos, enabled, onEnabled, applied, fidelity, onFidelity }: ModelCardProps) {
  const thumb = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = thumb.current;
    if (!c || !model) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(model.texture, 0, 0, c.width, c.height);
  }, [model]);

  const coverage = model ? Math.round(model.coverage * 100) : 0;
  let status: string;
  if (state === 'building') status = progress && progress[1] ? `Escaneando tus fotos… ${progress[0]}/${progress[1]}` : 'Escaneando tus fotos…';
  else if (state === 'ready' && model)
    status = `${model.used} foto${model.used === 1 ? '' : 's'} escaneada${model.used === 1 ? '' : 's'} · cara cubierta al ${coverage}%`;
  else if (state === 'error') status = 'No se pudo crear el modelo: no se detectó la cara en tus fotos.';
  else status = 'Añade tus fotos para crear el modelo.';

  return (
    <Section
      title="Modelo 3D de tu cara"
      icon={<Box size={12} />}
      actions={
        <label className="relative inline-flex cursor-pointer" title="Usar el modelo 3D">
          <input type="checkbox" className="peer sr-only" checked={enabled} onChange={(e) => onEnabled(e.target.checked)} />
          <span className="h-5 w-9 rounded-full bg-zinc-700 transition-colors peer-checked:bg-gradient-to-r peer-checked:from-sky-500 peer-checked:to-glow" />
          <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform peer-checked:translate-x-4" />
        </label>
      }
    >
      <div className={`flex items-center gap-3 rounded-xl bg-white/[0.035] p-2.5 ring-1 ring-inset ring-white/[0.06] ${enabled ? '' : 'opacity-50'}`}>
        <div className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br from-sky-500/20 to-glow/10 text-sky-300">
          {model ? <canvas ref={thumb} width={128} height={128} className="h-full w-full object-cover" /> : <Box size={20} />}
          {state === 'building' && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/45">
              <Loader2 size={18} className="animate-spin text-white" />
            </span>
          )}
        </div>
        <div className="min-w-0 text-xs leading-snug">
          <div className={state === 'error' ? 'text-amber-300' : state === 'ready' ? 'text-zinc-100' : 'text-zinc-300'}>{status}</div>
          {state === 'ready' && enabled && (
            <div className="mt-0.5 text-zinc-500">{applied ? 'Aplicado con el color y la luz de la escena.' : 'Elige la escena para aplicarlo.'}</div>
          )}
        </div>
      </div>
      {enabled && state === 'ready' && model && (
        <div className="space-y-1">
          <Slider label="Conservar tu forma" value={fidelity} min={0} max={100} defaultValue={65} unit="%" onChange={onFidelity} disabled={!applied} />
          <p className="text-[11px] leading-snug text-zinc-500">
            Más alto: tus ojos, nariz y boca mantienen sus proporciones y solo el borde se adapta. Más bajo: se deforma hacia la cara de la escena.
          </p>
        </div>
      )}
      {enabled && state === 'ready' && model && (coverage < 85 || photos < 3) && (
        <p className="text-xs leading-relaxed text-zinc-500">
          Para un modelo más completo añade fotos <b className="font-medium text-zinc-400">de frente, ¾ izquierda y ¾ derecha</b>, con buena luz y sin
          gafas ni pelo sobre la cara.
        </p>
      )}
      {!enabled && (
        <p className="text-xs leading-relaxed text-zinc-500">Modo foto única: se recorta la foto que mejor encaja y se pega sobre la escena.</p>
      )}
    </Section>
  );
}
