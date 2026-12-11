import type { ReactNode } from 'react';

interface SectionProps {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
}

/** Grupo de controles con título discreto (sin acordeones: interfaz más limpia). */
export function Section({ title, icon, children, actions }: SectionProps) {
  return (
    <section className="space-y-3.5 px-5 py-5 [&+&]:border-t [&+&]:border-white/[0.045]">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-400">
          {icon}
          {title}
        </h3>
        {actions}
      </div>
      {children}
    </section>
  );
}
