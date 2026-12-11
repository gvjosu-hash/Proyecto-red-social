import { Circle, Lasso, ScanFace, Sparkles } from 'lucide-react';
import type { MaskSettings } from '../types';
import { Button } from './ui/Button';
import { Section } from './ui/Section';
import { Slider } from './ui/Slider';

export type DetectStatus = { state: 'idle' | 'loading' | 'done' | 'error'; message?: string };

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
  onEditMask: () => void;
  editing: boolean;
}

export function MaskPanel(p: MaskPanelProps) {
  const shape = p.mask?.shape;
  const disabled = !p.mask;
  return (
    <Section title="Recorte del rostro" icon={<ScanFace size={13} />}>
      {!p.editing && (
        <Button className="w-full" disabled={disabled} onClick={p.onEditMask} icon={<ScanFace size={14} />}>
          Editar recorte en la foto origen (M)
        </Button>
      )}
      <Button
        variant="primary"
        className="w-full"
        disabled={disabled || p.detect.state === 'loading'}
        onClick={p.onDetect}
        icon={<Sparkles size={14} />}
      >
        {p.detect.state === 'loading' ? 'Detectando rostro…' : 'Recorte automático (IA local)'}
      </Button>
      {p.detect.message && (
        <p className={`text-[11px] leading-snug ${p.detect.state === 'error' ? 'text-amber-400' : 'text-emerald-400'}`}>
          {p.detect.message}
        </p>
      )}
      {p.hasAuto && shape?.kind === 'polygon' && (
        <Slider
          label="Margen del contorno %"
          value={p.autoMargin}
          min={-25}
          max={30}
          defaultValue={-4}
          onChange={p.onAutoMargin}
        />
      )}
      <div className="grid grid-cols-2 gap-1.5">
        <Button
          variant={shape?.kind === 'ellipse' ? 'active' : 'default'}
          disabled={disabled}
          icon={<Circle size={14} />}
          onClick={() => p.onKind('ellipse')}
        >
          Óvalo
        </Button>
        <Button
          variant={shape?.kind === 'polygon' ? 'active' : 'default'}
          disabled={disabled}
          icon={<Lasso size={14} />}
          onClick={() => p.onKind('polygon')}
        >
          Lazo / Polígono
        </Button>
      </div>
      <Slider
        label="Difuminado (feather) px"
        value={p.mask?.feather ?? 0}
        min={0}
        max={p.maxFeather}
        defaultValue={Math.round(p.maxFeather / 6)}
        disabled={disabled}
        onChange={p.onFeather}
      />
      {shape?.kind === 'ellipse' && (
        <>
          <Slider label="Ancho" value={shape.rx} min={4} max={Math.max(shape.rx * 2, 200)} onChange={(v) => p.onEllipse({ rx: v })} />
          <Slider label="Alto" value={shape.ry} min={4} max={Math.max(shape.ry * 2, 200)} onChange={(v) => p.onEllipse({ ry: v })} />
          <Slider label="Inclinación °" value={shape.rotation} min={-90} max={90} defaultValue={0} onChange={(v) => p.onEllipse({ rotation: v })} />
        </>
      )}
      <p className="text-[11px] leading-snug text-neutral-500">
        {shape?.kind === 'polygon'
          ? 'Lazo: arrastra para dibujar a mano alzada o haz clic punto a punto (doble clic / Enter / clic en el primer punto cierra, Esc cancela). Arrastra los vértices para afinar; Alt+arrastrar mueve todo.'
          : 'Óvalo: arrastra el interior para moverlo, los cuadrados para cambiar ancho/alto y el círculo para inclinar.'}
      </p>
    </Section>
  );
}
