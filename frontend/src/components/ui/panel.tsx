import * as React from "react";
import { cn } from "@/lib/utils";

/** Sección de un panel lateral con título. */
export function PanelSection({
  title,
  icon,
  action,
  children,
  className,
}: {
  title: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("space-y-3 border-b border-white/[0.06] px-4 py-4 last:border-0", className)}>
      <header className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground [&_svg]:size-3.5">
          {icon}
          {title}
        </h2>
        {action}
      </header>
      {children}
    </section>
  );
}
