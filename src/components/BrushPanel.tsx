import { Eraser, RotateCcw } from 'lucide-react';
import type { BrushSettings } from '../types';
import { Section } from './ui/Section';
import { Slider } from './ui/Slider';

interface BrushPanelProps {
  brush: BrushSettings;
  onChange: (b: BrushSettings) => void;
  onClear: () => void;
  disabled: boolean;
}

export function BrushPanel({ brush, onChange, onClear, disabled }: BrushPanelProps) {
  return (
    <Section
      title="Borrador suave"
      icon={<Eraser size={13} />}
      actions={
        <button className="icon-btn" title="Restaurar todo lo borrado" disabled={disabled} onClick={onClear}>
          <RotateCcw size={13} />
        </button>
      }
    >
      <Slider label="Tamaño px" value={brush.size} min={2} max={400} defaultValue={40} onChange={(v) => onChange({ ...brush, size: v })} />
      <Slider label="Dureza %" value={brush.hardness} min={0} max={100} defaultValue={30} onChange={(v) => onChange({ ...brush, hardness: v })} />
      <Slider label="Flujo %" value={brush.flow} min={1} max={100} defaultValue={60} onChange={(v) => onChange({ ...brush, flow: v })} />
      <p className="text-[11px] leading-snug text-neutral-500">
        <kbd>[</kbd>/<kbd>]</kbd> cambian el tamaño. Mantén <kbd>Alt</kbd> para restaurar zonas borradas.
      </p>
    </Section>
  );
}
