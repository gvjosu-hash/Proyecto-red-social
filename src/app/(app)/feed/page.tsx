"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { RefreshCw, Sparkles } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useApp } from "@/components/AppProvider";
import { ZoneBar } from "@/components/ZoneBar";
import { LocationGate } from "@/components/LocationGate";
import { PostCard } from "@/components/PostCard";
import { Empty } from "@/components/ui/Empty";
import { useNearbyPosts } from "@/hooks/useNearbyPosts";
import { POST_TYPES, POST_TYPE_LIST } from "@/lib/constants";
import type { PostType, SortMode } from "@/lib/types";

const SORTS: { value: SortMode; label: string }[] = [
  { value: "relevancia", label: "Relevante ahora" },
  { value: "cercania", label: "Más cerca" },
  { value: "recientes", label: "Más recientes" },
];

export default function FeedPage() {
  const supabase = createClient();
  const { user } = useApp();
  const [type, setType] = useState<PostType | null>(null);
  const [sort, setSort] = useState<SortMode>("relevancia");
  const [onlyMyNodes, setOnlyMyNodes] = useState(false);
  const [myNodeIds, setMyNodeIds] = useState<string[]>([]);

  useEffect(() => {
    if (!user) return;
    supabase
      .from("node_members")
      .select("node_id")
      .eq("user_id", user.id)
      .then(({ data }: { data: { node_id: string }[] | null }) => setMyNodeIds((data ?? []).map((d) => d.node_id)));
  }, [supabase, user]);

  const types = useMemo(() => (type ? [type] : null), [type]);
  const nodeIds = useMemo(() => (onlyMyNodes && myNodeIds.length ? myNodeIds : null), [onlyMyNodes, myNodeIds]);
  const { posts, loading, error, reload, fresh } = useNearbyPosts({ types, nodeIds, sort });

  return (
    <>
      <header className="sticky top-0 z-[999] space-y-3 border-b border-gray-200 bg-gray-50/95 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur">
        <div className="flex items-center justify-between">
          <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight">
            <span className="relative flex h-3 w-3">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-pulso-400 opacity-75" />
              <span className="relative inline-flex h-3 w-3 rounded-full bg-pulso-500" />
            </span>
            Pulso
          </h1>
          <Link href="/nodos" className="text-sm font-semibold text-pulso-600">
            Mis nodos
          </Link>
        </div>
        <ZoneBar />
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar">
          <Chip active={!type} onClick={() => setType(null)}>
            Todo
          </Chip>
          {POST_TYPE_LIST.map((t) => (
            <Chip key={t} active={type === t} onClick={() => setType(type === t ? null : t)}>
              {POST_TYPES[t].emoji} {POST_TYPES[t].label}
            </Chip>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 text-xs">
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortMode)}
            className="rounded-lg bg-transparent font-semibold text-gray-700 focus:outline-none"
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <label className={clsx("flex items-center gap-1.5", !myNodeIds.length && "opacity-50")}>
            <input
              type="checkbox"
              checked={onlyMyNodes}
              disabled={!myNodeIds.length}
              onChange={(e) => setOnlyMyNodes(e.target.checked)}
              className="accent-pulso-500"
            />
            Solo mis nodos
          </label>
        </div>
      </header>

      <LocationGate>
        {fresh > 0 && (
          <button
            onClick={reload}
            className="sticky top-[13.5rem] z-10 mx-auto mt-3 flex items-center gap-1.5 rounded-full bg-ink px-4 py-2 text-xs font-semibold text-white shadow-lg"
          >
            <Sparkles size={14} /> {fresh} {fresh === 1 ? "novedad" : "novedades"} cerca · Actualizar
          </button>
        )}
        <section className="space-y-3 p-4">
          {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {loading && !posts.length
            ? Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-40 animate-pulse rounded-2xl bg-gray-200" />)
            : posts.map((p) => <PostCard key={p.id} post={p} />)}
          {!loading && !posts.length && !error && (
            <Empty icon="🌱" title="Tu zona está tranquila">
              No hay publicaciones activas en este radio. Amplíalo o{" "}
              <Link href="/nueva" className="font-semibold text-pulso-600">
                sé el primero en publicar
              </Link>
              .
            </Empty>
          )}
          {posts.length > 0 && (
            <button onClick={reload} className="mx-auto flex items-center gap-1.5 py-4 text-xs text-gray-400">
              <RefreshCw size={12} /> Eso es todo en tu radio · Recargar
            </button>
          )}
        </section>
      </LocationGate>
    </>
  );
}

function Chip({ active, children, onClick }: { active: boolean; children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        "shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ring-1 transition",
        active ? "bg-pulso-500 text-white ring-pulso-500" : "bg-white text-gray-700 ring-gray-200",
      )}
    >
      {children}
    </button>
  );
}
