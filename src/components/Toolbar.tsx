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
  { id: 'move', label: 'Mover, escalar y girar', key: 'V', icon: <Move size={18} /> },
  { id: 'mask', label: 'Recorte del rostro', key: 'M', icon: <ScanFace size={18} /> },
  { id: 'eraser', label: 'Borrador suave', key: 'E', icon: <Eraser size={18} />, needsFace: true },
  { id: 'pickFace', label: 'Muestra de piel del rostro', key: 'O', icon: <Pipette size={18} className="text-violet-300" />, needsFace: true },
  { id: 'pickBg', label: 'Muestra de piel de la escena', key: 'I', icon: <Pipette size={18} className="text-amber-300" /> },
];

/** Barra de herramientas vertical (escritorio). */
export function Toolbar({ tool, onTool, onFlip, hasFace }: ToolbarProps) {
  return (
    <nav className="hidden w-14 shrink-0 flex-col items-center gap-1 border-r border-white/[0.05] bg-zinc-950 py-3 md:flex">
      {TOOLS.map((t) => (
        <button key={t.id} title={`${t.label} (${t.key})`} disabled={t.needsFace && !hasFace} onClick={() => onTool(t.id)} className={`tool-btn ${tool === t.id ? 'tool-btn-active' : ''}`}>
          {t.icon}
        </button>
      ))}
      <div className="my-2 h-px w-6 bg-white/10" />
      <button title="Voltear horizontalmente (H)" disabled={!hasFace} onClick={onFlip} className="tool-btn">
        <FlipHorizontal2 size={18} />
      </button>
    </nav>
  );
}
