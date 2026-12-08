import clsx from "clsx";
import { POST_TYPES } from "@/lib/constants";
import type { PostType } from "@/lib/types";

export function TypeBadge({ type, className }: { type: PostType; className?: string }) {
  const t = POST_TYPES[type];
  return (
    <span className={clsx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ring-1", t.badge, className)}>
      <span>{t.emoji}</span>
      {t.label}
    </span>
  );
}
