import { RotateCcw } from 'lucide-react';
import type { BrushSettings } from '../types';
import { Button } from './ui/Button';
import { Section } from './ui/Section';
import { Slider } from './ui/Slider';

interface BrushPanelProps {
  brush: BrushSettings;
  onChange: (b: BrushSettings) => void;
  onClear: () => void;
  disabled: boolean;
  /** modo restaurar fijo (útil en móvil, donde no hay tecla Alt) */
  restore: boolean;
  onRestore: (v: boolean) => void;
}

export function BrushPanel({ brush, onChange, onClear, disabled, restore, onRestore }: BrushPanelProps) {
  return (
    <Section
      title="Borrador suave"
      actions={
        <button className="icon-btn" title="Restaurar todo lo borrado" disabled={disabled} onClick={onClear}>
          <RotateCcw size={13} />
        </button>
      }
    >
      <Slider label="Tamaño" unit="px" value={brush.size} min={2} max={400} defaultValue={40} onChange={(v) => onChange({ ...brush, size: v })} />
      <Slider label="Dureza" unit="%" value={brush.hardness} min={0} max={100} defaultValue={30} onChange={(v) => onChange({ ...brush, hardness: v })} />
      <Slider label="Flujo" unit="%" value={brush.flow} min={1} max={100} defaultValue={60} onChange={(v) => onChange({ ...brush, flow: v })} />
      <div className="grid grid-cols-2 gap-2">
        <Button variant={restore ? 'default' : 'active'} onClick={() => onRestore(false)}>
          Borrar
        </Button>
        <Button variant={restore ? 'active' : 'default'} onClick={() => onRestore(true)}>
          Restaurar
        </Button>
      </div>
      <p className="text-xs leading-relaxed text-zinc-500">
        Pinta sobre los bordes sobrantes del rostro.<span className="hidden sm:inline"> <kbd>Alt</kbd> restaura · <kbd>[</kbd> <kbd>]</kbd> tamaño.</span>
      </p>
    </Section>
  );
}
