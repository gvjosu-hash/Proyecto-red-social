"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Hourglass } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useApp } from "@/components/AppProvider";
import { Empty } from "@/components/ui/Empty";
import { POST_TYPES } from "@/lib/constants";
import { formatDateTime } from "@/lib/format";
import type { PostType } from "@/lib/types";

interface Row {
  circle_id: string;
  circles: { id: string; expires_at: string; posts: { id: string; title: string; type: PostType } | null } | null;
}

export default function CirculosPage() {
  const supabase = createClient();
  const { user } = useApp();
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    if (!user) return;
    supabase
      .from("circle_members")
      .select("circle_id, circles(id, expires_at, posts(id, title, type))")
      .eq("user_id", user.id)
      .order("joined_at", { ascending: false })
      .then(({ data }: { data: Row[] | null }) => setRows(data ?? []));
  }, [supabase, user]);

  const now = Date.now();
  const active = (rows ?? []).filter((r) => r.circles && new Date(r.circles.expires_at).getTime() > now);
  const past = (rows ?? []).filter((r) => r.circles && new Date(r.circles.expires_at).getTime() <= now);

  return (
    <>
      <header className="px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))]">
        <h1 className="text-xl font-extrabold">Círculos</h1>
        <p className="text-sm text-gray-500">Chats privados y efímeros para pasar a la acción.</p>
      </header>
      <section className="space-y-2 p-4">
        {rows === null && Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-16 animate-pulse rounded-2xl bg-gray-200" />)}
        {rows && !active.length && (
          <Empty icon="💬" title="No estás en ningún círculo activo">
            Entra a una publicación y toca <b>“Quiero sumarme”</b> para coordinar con tus vecinos.
          </Empty>
        )}
        {active.map((r) => <CircleRow key={r.circle_id} row={r} />)}
        {past.length > 0 && (
          <>
            <h2 className="pt-4 text-xs font-semibold uppercase tracking-wide text-gray-400">Disueltos</h2>
            {past.map((r) => (
              <CircleRow key={r.circle_id} row={r} expired />
            ))}
          </>
        )}
      </section>
    </>
  );
}

function CircleRow({ row, expired }: { row: Row; expired?: boolean }) {
  const post = row.circles?.posts;
  return (
    <Link
      href={`/circulos/${row.circle_id}`}
      className={`flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-gray-200 ${expired ? "opacity-50" : ""}`}
    >
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gray-100 text-xl">
        {post ? POST_TYPES[post.type].emoji : "💬"}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{post?.title ?? "Círculo"}</p>
        <p className="flex items-center gap-1 text-xs text-gray-500">
          <Hourglass size={12} />
          {expired ? "Se disolvió" : "Se disuelve"} {row.circles && formatDateTime(row.circles.expires_at)}
        </p>
      </div>
    </Link>
  );
}
