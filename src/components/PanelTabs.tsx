import { Eraser, Images, Palette, ScanFace, SlidersHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';
import type { PanelTab } from '../types';

export const TABS: { id: PanelTab; label: string; icon: ReactNode }[] = [
  { id: 'photos', label: 'Fotos', icon: <Images size={19} /> },
  { id: 'mask', label: 'Recorte', icon: <ScanFace size={19} /> },
  { id: 'skin', label: 'Piel', icon: <Palette size={19} /> },
  { id: 'adjust', label: 'Ajustes', icon: <SlidersHorizontal size={19} /> },
  { id: 'brush', label: 'Borrador', icon: <Eraser size={19} /> },
];

interface TabBarProps {
  tab: PanelTab;
  /** en móvil, la pestaña se muestra "activa" solo si el panel está abierto */
  open?: boolean;
  onTab: (t: PanelTab) => void;
  disabled?: Partial<Record<PanelTab, boolean>>;
  variant: 'top' | 'bottom';
}

export function TabBar({ tab, open = true, onTab, disabled = {}, variant }: TabBarProps) {
  if (variant === 'top') {
    return (
      <div className="m-3 mb-1 flex gap-0.5 rounded-2xl bg-black/25 p-1 ring-1 ring-inset ring-white/[0.05]">
        {TABS.map((t) => (
          <button
            key={t.id}
            disabled={disabled[t.id]}
            onClick={() => onTab(t.id)}
            title={t.label}
            className={`flex flex-1 flex-col items-center gap-1 rounded-xl py-2 text-[10px] font-medium transition-all disabled:opacity-30 ${
              tab === t.id ? 'bg-white/[0.08] text-white shadow-sm ring-1 ring-inset ring-white/[0.06] [&>svg]:text-sky-300' : 'text-zinc-500 hover:text-zinc-200'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>
    );
  }
  return (
    <nav className="flex shrink-0 border-t border-white/[0.05] bg-zinc-950/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur">
      {TABS.map((t) => {
        const active = open && tab === t.id;
        return (
          <button
            key={t.id}
            disabled={disabled[t.id]}
            onClick={() => onTab(t.id)}
            className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors disabled:opacity-30 ${
              active ? 'text-sky-300' : tab === t.id ? 'text-zinc-200' : 'text-zinc-500'
            }`}
          >
            <span className={`flex h-8 w-14 items-center justify-center rounded-full transition-all ${active ? 'bg-gradient-to-br from-sky-500/30 to-glow/20 ring-1 ring-inset ring-sky-400/25' : ''}`}>{t.icon}</span>
            {t.label}
          </button>
        );
      })}
    </nav>
  );
}
