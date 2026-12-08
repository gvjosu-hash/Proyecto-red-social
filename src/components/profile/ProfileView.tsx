"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { MapPin, Award } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Avatar } from "@/components/ui/Avatar";
import { TypeBadge } from "@/components/TypeBadge";
import { Empty } from "@/components/ui/Empty";
import { reputationLevel, timeAgo } from "@/lib/format";
import type { FeedPost, Profile, PostType } from "@/lib/types";

interface ConfirmationRow {
  kind: "confirmo" | "util";
  created_at: string;
  posts: { id: string; title: string; type: PostType } | null;
}

const NEXT_LEVELS = [5, 25, 80, 200];

export function ProfileView({ profile, isMe, actions }: { profile: Profile; isMe: boolean; actions?: React.ReactNode }) {
  const supabase = createClient();
  const [tab, setTab] = useState<"posts" | "confirmations">("posts");
  const [posts, setPosts] = useState<FeedPost[] | null>(null);
  const [confirmations, setConfirmations] = useState<ConfirmationRow[] | null>(null);

  useEffect(() => {
    supabase
      .from("posts_view")
      .select("*")
      .eq("author_id", profile.id)
      .order("created_at", { ascending: false })
      .limit(50)
      .then(({ data }: { data: FeedPost[] | null }) => setPosts(data ?? []));
    supabase
      .from("confirmations")
      .select("kind, created_at, posts(id, title, type)")
      .eq("user_id", profile.id)
      .order("created_at", { ascending: false })
      .limit(50)
      .then(({ data }: { data: ConfirmationRow[] | null }) => setConfirmations(data ?? []));
  }, [supabase, profile.id]);

  const level = reputationLevel(profile.reputation);
  const nextGoal = NEXT_LEVELS.find((n) => n > profile.reputation);
  const prevGoal = [...NEXT_LEVELS].reverse().find((n) => n <= profile.reputation) ?? 0;
  const progress = nextGoal ? ((profile.reputation - prevGoal) / (nextGoal - prevGoal)) * 100 : 100;
  const totalConfirms = (posts ?? []).reduce((a, p) => a + p.confirm_count, 0);
  const totalUseful = (posts ?? []).reduce((a, p) => a + p.useful_count, 0);

  return (
    <div>
      <div className="bg-gradient-to-b from-pulso-100 to-gray-50 px-4 pb-4 pt-[max(1.5rem,env(safe-area-inset-top))]">
        <div className="flex items-start gap-4">
          <Avatar name={profile.full_name} url={profile.avatar_url} size={76} className="ring-4 ring-white" />
          <div className="min-w-0 flex-1 pt-1">
            <h1 className="truncate text-xl font-bold">{profile.full_name || "Vecino"}</h1>
            {(profile.neighborhood || profile.city) && (
              <p className="flex items-center gap-1 text-sm text-gray-600">
                <MapPin size={14} /> {[profile.neighborhood, profile.city].filter(Boolean).join(", ")}
              </p>
            )}
            <p className={clsx("mt-0.5 flex items-center gap-1 text-sm font-semibold", level.color)}>
              <Award size={14} /> {level.label}
            </p>
          </div>
        </div>
        {profile.bio && <p className="mt-3 text-sm text-gray-700">{profile.bio}</p>}

        <div className="mt-4 rounded-2xl bg-white p-4 ring-1 ring-gray-200">
          <div className="flex items-baseline justify-between">
            <p className="text-sm text-gray-500">Reputación de utilidad</p>
            <p className="text-2xl font-extrabold tabular-nums">{profile.reputation}</p>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-gray-100">
            <div className="h-full rounded-full bg-gradient-to-r from-pulso-400 to-pulso-600" style={{ width: `${progress}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-gray-400">
            {nextGoal ? `${nextGoal - profile.reputation} pts para el próximo nivel` : "Nivel máximo"} · Confirmo = +1 · Útil = +2
          </p>
          <div className="mt-3 grid grid-cols-3 divide-x divide-gray-100 text-center">
            <Stat label="Publicaciones" value={posts?.length ?? "–"} />
            <Stat label="Confirmaciones" value={totalConfirms} />
            <Stat label="Útiles" value={totalUseful} />
          </div>
        </div>
        {actions && <div className="mt-3">{actions}</div>}
      </div>

      <div className="sticky top-0 z-10 flex border-b border-gray-200 bg-gray-50 px-4">
        {(["posts", "confirmations"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={clsx(
              "flex-1 border-b-2 py-3 text-sm font-semibold",
              tab === t ? "border-pulso-500 text-ink" : "border-transparent text-gray-500",
            )}
          >
            {t === "posts" ? "Publicaciones" : isMe ? "Mis validaciones" : "Validaciones"}
          </button>
        ))}
      </div>

      <section className="space-y-2 p-4">
        {tab === "posts" &&
          (posts === null ? (
            <Skeleton />
          ) : posts.length ? (
            posts.map((p) => (
              <Link key={p.id} href={`/post/${p.id}`} className="flex items-center gap-3 rounded-xl bg-white p-3 ring-1 ring-gray-200">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <TypeBadge type={p.type} />
                    <span className="text-xs text-gray-400">{timeAgo(p.created_at)}</span>
                    {p.status === "resuelta" && <span className="text-xs text-gray-400">· resuelta</span>}
                  </div>
                  <p className="mt-1 truncate text-sm font-semibold">{p.title}</p>
                </div>
                <div className="text-right text-xs text-gray-500">
                  ✅ {p.confirm_count}
                  <br />💡 {p.useful_count}
                </div>
              </Link>
            ))
          ) : (
            <Empty icon="📝" title="Sin publicaciones todavía" />
          ))}
        {tab === "confirmations" &&
          (confirmations === null ? (
            <Skeleton />
          ) : confirmations.length ? (
            confirmations
              .filter((c) => c.posts)
              .map((c, i) => (
                <Link
                  key={i}
                  href={`/post/${c.posts!.id}`}
                  className="flex items-center gap-3 rounded-xl bg-white p-3 ring-1 ring-gray-200"
                >
                  <span className="text-xl">{c.kind === "util" ? "💡" : "✅"}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{c.posts!.title}</p>
                    <p className="text-xs text-gray-400">
                      {c.kind === "util" ? "Marcó como útil" : "Confirmó"} · {timeAgo(c.created_at)}
                    </p>
                  </div>
                </Link>
              ))
          ) : (
            <Empty icon="🤝" title="Sin validaciones todavía" />
          ))}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div>
      <p className="text-lg font-bold tabular-nums">{value}</p>
      <p className="text-[11px] text-gray-500">{label}</p>
    </div>
  );
}

function Skeleton() {
  return (
    <>
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="h-16 animate-pulse rounded-xl bg-gray-200" />
      ))}
    </>
  );
}
