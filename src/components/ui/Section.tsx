import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

interface SectionProps {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  actions?: ReactNode;
}

export function Section({ title, icon, children, defaultOpen = true, actions }: SectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-white/5">
      <div className="flex items-center justify-between px-3 py-2">
        <button
          className="flex flex-1 items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-neutral-300 hover:text-white"
          onClick={() => setOpen((o) => !o)}
        >
          <ChevronDown size={13} className={`transition-transform ${open ? '' : '-rotate-90'}`} />
          {icon}
          {title}
        </button>
        {actions}
      </div>
      {open && <div className="space-y-3 px-3 pb-3">{children}</div>}
    </section>
  );
}
