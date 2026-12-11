import { Eraser, FlipHorizontal2, Move, Pipette, ScanFace } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Tool } from '../types';

interface ToolbarProps {
  tool: Tool;
  onTool: (t: Tool) => void;
  onFlip: () => void;
  hasFace: boolean;
}

const TOOLS: { id: Tool; label: string; key: string; icon: ReactNode; needsFace?: boolean }[] = [
  { id: 'move', label: 'Mover / Escalar / Rotar', key: 'V', icon: <Move size={18} /> },
  { id: 'mask', label: 'Recorte del rostro (elipse, lazo, auto)', key: 'M', icon: <ScanFace size={18} /> },
  { id: 'eraser', label: 'Borrador suave (Alt = restaurar)', key: 'E', icon: <Eraser size={18} />, needsFace: true },
  { id: 'pickBg', label: 'Cuentagotas: piel del FONDO', key: 'I', icon: <Pipette size={18} className="text-amber-400" /> },
  { id: 'pickFace', label: 'Cuentagotas: piel del ROSTRO', key: 'O', icon: <Pipette size={18} className="text-violet-400" />, needsFace: true },
];

export function Toolbar({ tool, onTool, onFlip, hasFace }: ToolbarProps) {
  return (
    <nav className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-white/5 bg-neutral-900 py-2">
      {TOOLS.map((t) => (
        <button
          key={t.id}
          title={`${t.label} (${t.key})`}
          disabled={t.needsFace && !hasFace}
          onClick={() => onTool(t.id)}
          className={`tool-btn ${tool === t.id ? 'tool-btn-active' : ''}`}
        >
          {t.icon}
          <span className="absolute bottom-0.5 right-1 text-[8px] text-neutral-500">{t.key}</span>
        </button>
      ))}
      <div className="my-1 h-px w-7 bg-white/10" />
      <button title="Voltear horizontalmente (H)" disabled={!hasFace} onClick={onFlip} className="tool-btn">
        <FlipHorizontal2 size={18} />
        <span className="absolute bottom-0.5 right-1 text-[8px] text-neutral-500">H</span>
      </button>
    </nav>
  );
}
