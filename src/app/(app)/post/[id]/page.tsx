"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CalendarClock, CheckCheck, Clock, MapPin, MessagesSquare, Radio, Share2, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useApp } from "@/components/AppProvider";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { TypeBadge } from "@/components/TypeBadge";
import { ConfirmButtons } from "@/components/ConfirmButtons";
import { MapView } from "@/components/Maps";
import { Empty } from "@/components/ui/Empty";
import { formatDateTime, formatDistance, haversineMeters, reputationLevel, timeAgo } from "@/lib/format";
import type { FeedPost } from "@/lib/types";

export default function PostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const supabase = createClient();
  const router = useRouter();
  const { user, location } = useApp();
  const [post, setPost] = useState<FeedPost | null>(null);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase
      .from("posts_view")
      .select("*")
      .eq("id", id)
      .maybeSingle()
      .then(({ data }: { data: FeedPost | null }) => {
        setPost(data);
        setLoading(false);
      });
  }, [supabase, id]);

  if (loading) return <div className="m-4 h-96 animate-pulse rounded-2xl bg-gray-200" />;
  if (!post)
    return (
      <Empty icon="🫥" title="Esta publicación ya no existe">
        <Link href="/feed" className="font-semibold text-pulso-600">
          Volver al feed
        </Link>
      </Empty>
    );

  const isMine = user?.id === post.author_id;
  const distance = location ? haversineMeters(location, post) : null;
  const level = reputationLevel(post.author_reputation);
  const expired = post.expires_at ? new Date(post.expires_at) < new Date() : false;

  async function joinCircle() {
    setJoining(true);
    setError(null);
    const { data, error } = await supabase.rpc("join_circle", { p_post_id: post!.id });
    setJoining(false);
    if (error) setError(error.message);
    else router.push(`/circulos/${data}`);
  }

  async function toggleResolved() {
    const status = post!.status === "resuelta" ? "activa" : "resuelta";
    const { error } = await supabase.from("posts").update({ status }).eq("id", post!.id);
    if (!error) setPost({ ...post!, status });
  }

  async function remove() {
    if (!confirm("¿Eliminar esta publicación? No se puede deshacer.")) return;
    const { error } = await supabase.from("posts").delete().eq("id", post!.id);
    if (!error) router.replace("/feed");
  }

  async function share() {
    const url = window.location.href;
    if (navigator.share) await navigator.share({ title: post!.title, url }).catch(() => {});
    else {
      await navigator.clipboard.writeText(url);
      alert("Enlace copiado");
    }
  }

  return (
    <article>
      <header className="sticky top-0 z-[999] flex items-center justify-between bg-gray-50/95 px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur">
        <button onClick={() => router.back()} className="rounded-full p-2 hover:bg-gray-200" aria-label="Volver">
          <ArrowLeft size={22} />
        </button>
        <button onClick={share} className="rounded-full p-2 hover:bg-gray-200" aria-label="Compartir">
          <Share2 size={20} />
        </button>
      </header>

      {post.media_url && (
        <div className="relative bg-black">
          {post.media_type === "video" ? (
            <video src={post.media_url} className="max-h-[70vh] w-full object-contain" controls playsInline autoPlay muted loop />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={post.media_url} alt={post.title} className="max-h-[70vh] w-full object-contain" />
          )}
          {post.is_live_capture && (
            <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-pulso-500 px-2 py-0.5 text-[11px] font-bold uppercase text-white">
              <Radio size={12} /> Capturado en vivo
            </span>
          )}
        </div>
      )}

      <div className="space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <TypeBadge type={post.type} />
          {post.node_name && (
            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs">
              {post.node_icon} {post.node_name}
            </span>
          )}
          {post.status === "resuelta" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-gray-800 px-2 py-0.5 text-xs font-semibold text-white">
              <CheckCheck size={12} /> Resuelta
            </span>
          )}
        </div>

        <h1 className="text-2xl font-bold leading-tight">{post.title}</h1>
        {post.body && <p className="whitespace-pre-line text-gray-700">{post.body}</p>}

        <ul className="space-y-1.5 text-sm text-gray-600">
          {post.event_at && (
            <li className="flex items-center gap-2 font-medium text-violet-700">
              <CalendarClock size={16} /> {formatDateTime(post.event_at)}
            </li>
          )}
          <li className="flex items-center gap-2">
            <MapPin size={16} /> {post.address || "Ubicación marcada en el mapa"}
            {distance != null && <span className="text-gray-400">· {formatDistance(distance)}</span>}
          </li>
          <li className="flex items-center gap-2">
            <Clock size={16} /> Publicado {timeAgo(post.created_at)}
            {post.expires_at && (
              <span className="text-gray-400">
                · {expired ? "expiró" : "visible hasta"} {formatDateTime(post.expires_at)}
              </span>
            )}
          </li>
        </ul>

        <div className="rounded-2xl bg-white p-4 ring-1 ring-gray-200">
          <p className="mb-3 text-sm text-gray-500">
            {isMine
              ? "Tus vecinos pueden validar esta publicación."
              : post.type === "alerta"
                ? "¿Lo estás viendo también? Confírmalo para que otros sepan que es real."
                : "¿Te sirvió? Marcarlo como útil suma reputación a quien lo compartió."}
          </p>
          <ConfirmButtons post={post} size="lg" />
        </div>

        <div className="rounded-2xl bg-gradient-to-br from-ink to-gray-800 p-4 text-white">
          <div className="flex items-start gap-3">
            <MessagesSquare className="mt-0.5 shrink-0 text-pulso-300" />
            <div className="flex-1">
              <p className="font-semibold">Círculo de esta publicación</p>
              <p className="mt-0.5 text-sm text-white/70">
                Un chat privado y temporal con quienes quieren actuar. Se disuelve solo cuando la publicación deja de ser relevante.
              </p>
            </div>
          </div>
          {error && <p className="mt-3 rounded-lg bg-red-500/20 p-2 text-sm">{error}</p>}
          <Button className="mt-4 w-full" onClick={joinCircle} loading={joining}>
            {post.circle_id ? "Entrar al círculo" : isMine ? "Abrir círculo" : "Quiero sumarme"}
          </Button>
        </div>

        <Link href={`/perfil/${post.author_id}`} className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-gray-200">
          <Avatar name={post.author_name} url={post.author_avatar} size={44} />
          <div className="flex-1">
            <p className="font-semibold">{post.author_name}</p>
            <p className="text-xs text-gray-500">
              <span className={level.color}>{level.label}</span> · {post.author_reputation} pts de utilidad
              {post.author_neighborhood && ` · ${post.author_neighborhood}`}
            </p>
          </div>
        </Link>

        <div className="h-48 overflow-hidden rounded-2xl ring-1 ring-gray-200">
          <MapView center={{ lat: post.lat, lng: post.lng }} radiusKm={0.3} posts={[post]} me={false} />
        </div>

        {isMine && (
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={toggleResolved}>
              <CheckCheck size={16} /> {post.status === "resuelta" ? "Reabrir" : "Marcar resuelta"}
            </Button>
            <Button variant="danger" onClick={remove} aria-label="Eliminar">
              <Trash2 size={16} />
            </Button>
          </div>
        )}
      </div>
    </article>
  );
}
