"use client";

import { useState } from "react";
import { CheckCircle2, Lightbulb } from "lucide-react";
import clsx from "clsx";
import { createClient } from "@/lib/supabase/client";
import { useApp } from "./AppProvider";
import type { FeedPost } from "@/lib/types";

type Kind = "confirmo" | "util";

export function ConfirmButtons({ post, size = "sm" }: { post: FeedPost; size?: "sm" | "lg" }) {
  const supabase = createClient();
  const { user } = useApp();
  const [state, setState] = useState({
    confirmo: { on: post.my_confirmed, count: post.confirm_count },
    util: { on: post.my_useful, count: post.useful_count },
  });
  const [busy, setBusy] = useState<Kind | null>(null);
  const isMine = user?.id === post.author_id;

  async function toggle(kind: Kind) {
    if (!user || isMine || busy) return;
    const prev = state[kind];
    const next = { on: !prev.on, count: prev.count + (prev.on ? -1 : 1) };
    setState((s) => ({ ...s, [kind]: next }));
    setBusy(kind);
    const { error } = prev.on
      ? await supabase.from("confirmations").delete().match({ post_id: post.id, user_id: user.id, kind })
      : await supabase.from("confirmations").insert({ post_id: post.id, user_id: user.id, kind });
    if (error) setState((s) => ({ ...s, [kind]: prev }));
    setBusy(null);
  }

  const btn = (kind: Kind, label: string, Icon: typeof CheckCircle2, activeCls: string) => (
    <button
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggle(kind);
      }}
      disabled={isMine}
      title={isMine ? "No puedes validar tu propia publicación" : label}
      className={clsx(
        "inline-flex items-center gap-1.5 rounded-full font-semibold ring-1 transition active:scale-95 disabled:cursor-default",
        size === "lg" ? "px-4 py-2 text-sm" : "px-3 py-1.5 text-xs",
        state[kind].on ? activeCls : "bg-white text-gray-600 ring-gray-200 hover:bg-gray-50",
      )}
    >
      <Icon size={size === "lg" ? 18 : 15} />
      {label}
      <span className="tabular-nums opacity-80">{state[kind].count}</span>
    </button>
  );

  return (
    <div className="flex flex-wrap gap-2">
      {btn("confirmo", "Confirmo", CheckCircle2, "bg-sky-500 text-white ring-sky-500")}
      {btn("util", "Útil", Lightbulb, "bg-emerald-500 text-white ring-emerald-500")}
    </div>
  );
}
