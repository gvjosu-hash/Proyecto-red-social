import { Download, Eye, Loader2, Redo2, Share2, Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from './ui/Button';

export type ExportFormat = 'png' | 'jpg';

interface TopBarProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onCompare: (showOriginal: boolean) => void;
  comparing: boolean;
  canExport: boolean;
  onExport: (format: ExportFormat, quality: number, share: boolean) => void;
  exporting: boolean;
  bgInfo: string | null;
}

const canShareFiles = () => {
  try {
    return typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([], 'x.png', { type: 'image/png' })] });
  } catch {
    return false;
  }
};

export function TopBar(p: TopBarProps) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<ExportFormat>('jpg');
  const [quality, setQuality] = useState(92);
  const [share] = useState(canShareFiles);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !popRef.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);

  return (
    <header className="relative z-20 flex h-12 shrink-0 items-center gap-1 border-b border-white/[0.05] bg-zinc-950/80 px-2 pt-[env(safe-area-inset-top)] backdrop-blur sm:px-3">
      <div className="flex items-center gap-2 pr-2">
        <img src="/favicon.svg" alt="" className="h-7 w-7" />
        <span className="hidden text-sm font-semibold tracking-tight text-zinc-100 sm:inline">FaceBlend</span>
      </div>
      <Button variant="ghost" className="px-2.5" icon={<Undo2 size={16} />} disabled={!p.canUndo} onClick={p.onUndo} title="Deshacer (Ctrl+Z)" aria-label="Deshacer" />
      <Button variant="ghost" className="px-2.5" icon={<Redo2 size={16} />} disabled={!p.canRedo} onClick={p.onRedo} title="Rehacer (Ctrl+Y)" aria-label="Rehacer" />
      <Button
        variant={p.comparing ? 'active' : 'ghost'}
        icon={<Eye size={16} />}
        disabled={!p.canExport}
        title="Mantén pulsado para ver el original (tecla \)"
        onPointerDown={(e) => {
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          p.onCompare(true);
        }}
        onPointerUp={() => p.onCompare(false)}
        onPointerCancel={() => p.onCompare(false)}
        onContextMenu={(e) => e.preventDefault()}
        className="no-callout touch-none select-none"
      >
        <span className="hidden sm:inline">{p.comparing ? 'Original' : 'Mantén para comparar'}</span>
      </Button>
      <div className="flex-1" />
      {p.bgInfo && <span className="mr-2 hidden text-xs tabular-nums text-zinc-500 lg:inline">{p.bgInfo}</span>}
      <div ref={popRef} className="relative">
        <Button variant="primary" icon={p.exporting ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} disabled={!p.canExport || p.exporting} onClick={() => setOpen((o) => !o)}>
          Guardar
        </Button>
        {open && (
          <div className="absolute right-0 top-11 w-64 space-y-3 rounded-2xl bg-zinc-900 p-4 shadow-2xl ring-1 ring-white/10">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-zinc-100">Guardar imagen</span>
              <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Cerrar">
                <X size={14} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-white/[0.04] p-1">
              {(['jpg', 'png'] as const).map((f) => (
                <button key={f} onClick={() => setFormat(f)} className={`rounded-md py-1.5 text-xs font-medium uppercase ${format === f ? 'bg-zinc-700 text-white' : 'text-zinc-400'}`}>
                  {f}
                </button>
              ))}
            </div>
            {format === 'jpg' ? (
              <label className="flex items-center justify-between text-xs text-zinc-400">
                Calidad
                <input type="range" min={60} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="editor-range mx-3 flex-1" style={{ background: '#3f3f46' }} />
                <span className="w-8 text-right tabular-nums text-zinc-300">{quality}</span>
              </label>
            ) : (
              <p className="text-xs text-zinc-500">Sin pérdida, archivo más grande.</p>
            )}
            <p className="text-xs text-zinc-500">Resolución original de la escena{p.bgInfo ? ` (${p.bgInfo})` : ''}.</p>
            <div className={`grid gap-2 ${share ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <Button variant="primary" icon={<Download size={14} />} onClick={() => { setOpen(false); p.onExport(format, quality / 100, false); }}>
                Descargar
              </Button>
              {share && (
                <Button icon={<Share2 size={14} />} onClick={() => { setOpen(false); p.onExport(format, quality / 100, true); }}>
                  Compartir
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
