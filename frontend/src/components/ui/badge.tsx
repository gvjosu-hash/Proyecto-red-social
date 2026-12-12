import * as React from "react";
import { cn } from "@/lib/utils";

export function Badge({ className, tone = "default", ...props }: React.HTMLAttributes<HTMLSpanElement> & { tone?: "default" | "good" | "warn" | "accent" }) {
  const tones = {
    default: "bg-white/[0.06] text-muted-foreground ring-white/10",
    good: "bg-emerald-500/10 text-emerald-300 ring-emerald-400/20",
    warn: "bg-amber-500/10 text-amber-300 ring-amber-400/20",
    accent: "bg-violet-500/15 text-violet-200 ring-violet-400/25",
  };
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", tones[tone], className)} {...props} />;
}
