"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { Check, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useApp } from "@/components/AppProvider";
import type { NodeItem } from "@/lib/types";

export default function NodosPage() {
  const supabase = createClient();
  const { user } = useApp();
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [mine, setMine] = useState<Set<string>>(new Set());
  const [counts, setCounts] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!user) return;
    Promise.all([
      supabase.from("nodes").select("*").order("name"),
      supabase.from("node_members").select("node_id, user_id"),
    ]).then(([n, m]) => {
      setNodes((n.data as NodeItem[]) ?? []);
      const rows = (m.data as { node_id: string; user_id: string }[]) ?? [];
      setMine(new Set(rows.filter((r) => r.user_id === user.id).map((r) => r.node_id)));
      const c: Record<string, number> = {};
      rows.forEach((r) => (c[r.node_id] = (c[r.node_id] ?? 0) + 1));
      setCounts(c);
    });
  }, [supabase, user]);

  async function toggle(nodeId: string) {
    if (!user) return;
    const joined = mine.has(nodeId);
    const next = new Set(mine);
    joined ? next.delete(nodeId) : next.add(nodeId);
    setMine(next);
    setCounts((c) => ({ ...c, [nodeId]: (c[nodeId] ?? 0) + (joined ? -1 : 1) }));
    const { error } = joined
      ? await supabase.from("node_members").delete().match({ node_id: nodeId, user_id: user.id })
      : await supabase.from("node_members").insert({ node_id: nodeId, user_id: user.id });
    if (error) setMine(mine);
  }

  return (
    <>
      <header className="px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))]">
        <h1 className="text-xl font-extrabold">Nodos de interés</h1>
        <p className="text-sm text-gray-500">
          En Pulso no sigues personas: te sumas a temas. Filtra tu feed con “Solo mis nodos”.
        </p>
      </header>
      <section className="grid grid-cols-1 gap-2 p-4 sm:grid-cols-2">
        {nodes.map((n) => {
          const joined = mine.has(n.id);
          return (
            <button
              key={n.id}
              onClick={() => toggle(n.id)}
              className={clsx(
                "flex items-center gap-3 rounded-2xl bg-white p-3 text-left ring-1 transition",
                joined ? "ring-2" : "ring-gray-200",
              )}
              style={joined ? { ["--tw-ring-color" as string]: n.color } : undefined}
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-xl" style={{ background: `${n.color}1a` }}>
                {n.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{n.name}</span>
                <span className="block truncate text-xs text-gray-500">{n.description}</span>
                <span className="text-[11px] text-gray-400">{counts[n.id] ?? 0} vecinos</span>
              </span>
              <span
                className={clsx("flex h-8 w-8 items-center justify-center rounded-full", joined ? "text-white" : "bg-gray-100 text-gray-500")}
                style={joined ? { background: n.color } : undefined}
              >
                {joined ? <Check size={16} /> : <Plus size={16} />}
              </span>
            </button>
          );
        })}
      </section>
    </>
  );
}
