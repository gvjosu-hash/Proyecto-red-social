import { Download, Eye, Redo2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from './ui/Button';

interface TopBarProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onCompare: (showOriginal: boolean) => void;
  comparing: boolean;
  canExport: boolean;
  onExport: (format: 'png' | 'jpg', quality: number) => void;
  exporting: boolean;
  bgInfo: string | null;
}

export function TopBar(p: TopBarProps) {
  const [format, setFormat] = useState<'png' | 'jpg'>('png');
  const [quality, setQuality] = useState(92);
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-white/5 bg-neutral-900 px-3">
      <div className="flex items-center gap-2 pr-3">
        <img src="/favicon.svg" alt="" className="h-6 w-6" />
        <span className="text-sm font-semibold tracking-tight text-neutral-100">FaceBlend</span>
        <span className="hidden text-[11px] text-neutral-500 md:inline">montaje facial · 100% local</span>
      </div>
      <div className="h-5 w-px bg-white/10" />
      <Button variant="ghost" icon={<Undo2 size={15} />} disabled={!p.canUndo} onClick={p.onUndo} title="Deshacer (Ctrl+Z)" />
      <Button variant="ghost" icon={<Redo2 size={15} />} disabled={!p.canRedo} onClick={p.onRedo} title="Rehacer (Ctrl+Shift+Z / Ctrl+Y)" />
      <div className="h-5 w-px bg-white/10" />
      <Button
        variant={p.comparing ? 'active' : 'default'}
        icon={<Eye size={15} />}
        disabled={!p.canExport}
        title="Mantén pulsado para ver el Antes (tecla \)"
        onPointerDown={(e) => {
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          p.onCompare(true);
        }}
        onPointerUp={() => p.onCompare(false)}
        onPointerCancel={() => p.onCompare(false)}
        onContextMenu={(e) => e.preventDefault()}
        className="select-none"
      >
        {p.comparing ? 'Antes' : 'Antes / Después'}
      </Button>
      <div className="flex-1" />
      {p.bgInfo && <span className="hidden text-[11px] tabular-nums text-neutral-500 lg:inline">{p.bgInfo}</span>}
      <select
        className="rounded-md border border-white/10 bg-neutral-800 px-2 py-1.5 text-xs text-neutral-200 outline-none"
        value={format}
        onChange={(e) => setFormat(e.target.value as 'png' | 'jpg')}
      >
        <option value="png">PNG</option>
        <option value="jpg">JPG</option>
      </select>
      {format === 'jpg' && (
        <label className="flex items-center gap-1 text-[11px] text-neutral-400">
          Calidad
          <input
            type="number"
            min={50}
            max={100}
            value={quality}
            onChange={(e) => setQuality(Math.min(100, Math.max(50, Number(e.target.value) || 92)))}
            className="w-12 rounded border border-white/10 bg-neutral-800 px-1 py-1 text-neutral-200 outline-none"
          />
        </label>
      )}
      <Button
        variant="primary"
        icon={<Download size={15} />}
        disabled={!p.canExport || p.exporting}
        onClick={() => p.onExport(format, quality / 100)}
      >
        {p.exporting ? 'Exportando…' : 'Descargar'}
      </Button>
    </header>
  );
}
