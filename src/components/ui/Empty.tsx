import type { ReactNode } from "react";

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <div className="mb-3 text-4xl">{icon}</div>
      <h3 className="font-semibold text-ink">{title}</h3>
      {children && <div className="mt-1 max-w-xs text-sm text-gray-500">{children}</div>}
    </div>
  );
}
