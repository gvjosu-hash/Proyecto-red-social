"use client";

import { use, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { ArrowLeft, Hourglass, LogOut, Send, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useApp } from "@/components/AppProvider";
import { Avatar } from "@/components/ui/Avatar";
import { Empty } from "@/components/ui/Empty";
import { POST_TYPES } from "@/lib/constants";
import type { Message, PostType } from "@/lib/types";

interface CircleInfo {
  id: string;
  expires_at: string;
  posts: { id: string; title: string; type: PostType } | null;
}
interface Member {
  user_id: string;
  profiles: { full_name: string; avatar_url: string | null } | null;
}

function useCountdown(iso?: string) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  if (!iso) return { expired: false, label: "" };
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return { expired: true, label: "Círculo disuelto" };
  const h = Math.floor(ms / 3600_000);
  const m = Math.floor((ms % 3600_000) / 60_000);
  return { expired: false, label: h >= 24 ? `Se disuelve en ${Math.floor(h / 24)}d ${h % 24}h` : `Se disuelve en ${h}h ${m}m` };
}

export default function CirclePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const supabase = createClient();
  const router = useRouter();
  const { user } = useApp();
  const [circle, setCircle] = useState<CircleInfo | null | undefined>(undefined);
  const [members, setMembers] = useState<Member[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { expired, label } = useCountdown(circle?.expires_at);

  const memberMap = useMemo(() => new Map(members.map((m) => [m.user_id, m.profiles])), [members]);

  useEffect(() => {
    let active = true;
    async function load() {
      const [c, m, msgs] = await Promise.all([
        supabase.from("circles").select("id, expires_at, posts(id, title, type)").eq("id", id).maybeSingle(),
        supabase.from("circle_members").select("user_id, profiles(full_name, avatar_url)").eq("circle_id", id),
        supabase.from("messages").select("*").eq("circle_id", id).order("created_at").limit(500),
      ]);
      if (!active) return;
      setCircle((c.data as CircleInfo) ?? null);
      setMembers((m.data as Member[]) ?? []);
      setMessages((msgs.data as Message[]) ?? []);
    }
    load();

    const channel = supabase
      .channel(`circle-${id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `circle_id=eq.${id}` },
        (payload: { new: Message }) => {
          setMessages((prev) => (prev.some((x) => x.id === payload.new.id) ? prev : [...prev, payload.new]));
          // Si escribe alguien nuevo, refresca los miembros
          supabase
            .from("circle_members")
            .select("user_id, profiles(full_name, avatar_url)")
            .eq("circle_id", id)
            .then(({ data }: { data: Member[] | null }) => data && setMembers(data));
        },
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [supabase, id]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages.length]);

  const isMember = !!user && memberMap.has(user.id);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body || !user) return;
    setSending(true);
    const { data, error } = await supabase.from("messages").insert({ circle_id: id, user_id: user.id, body }).select().single();
    setSending(false);
    if (!error && data) {
      setText("");
      setMessages((prev) => (prev.some((x) => x.id === data.id) ? prev : [...prev, data as Message]));
    }
  }

  async function leave() {
    if (!user || !confirm("¿Salir de este círculo?")) return;
    await supabase.from("circle_members").delete().match({ circle_id: id, user_id: user.id });
    router.replace("/circulos");
  }

  if (circle === undefined) return <div className="m-4 h-96 animate-pulse rounded-2xl bg-gray-200" />;
  if (circle === null)
    return (
      <Empty icon="🌫️" title="Este círculo ya no existe">
        Los círculos se disuelven cuando su publicación deja de ser relevante.
      </Empty>
    );

  return (
    <div className="flex h-[calc(100dvh-6rem)] flex-col">
      <header className="border-b border-gray-200 bg-white px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <div className="flex items-center gap-1">
          <button onClick={() => router.push("/circulos")} className="rounded-full p-2 hover:bg-gray-100" aria-label="Volver">
            <ArrowLeft size={20} />
          </button>
          <Link href={circle.posts ? `/post/${circle.posts.id}` : "#"} className="min-w-0 flex-1">
            <p className="truncate font-semibold">
              {circle.posts && POST_TYPES[circle.posts.type].emoji} {circle.posts?.title ?? "Círculo"}
            </p>
            <p className={clsx("flex items-center gap-1 text-xs", expired ? "text-red-600" : "text-gray-500")}>
              <Hourglass size={11} /> {label} · <Users size={11} /> {members.length}
            </p>
          </Link>
          {isMember && (
            <button onClick={leave} className="rounded-full p-2 text-gray-500 hover:bg-gray-100" aria-label="Salir">
              <LogOut size={18} />
            </button>
          )}
        </div>
        <div className="mt-1 flex -space-x-2 px-2">
          {members.slice(0, 12).map((m) => (
            <Avatar key={m.user_id} name={m.profiles?.full_name ?? "?"} url={m.profiles?.avatar_url} size={24} className="ring-2 ring-white" />
          ))}
        </div>
      </header>

      <div ref={scrollRef} className="flex-1 space-y-2 overflow-y-auto p-4">
        {!isMember && (
          <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
            No eres parte de este círculo.{" "}
            {circle.posts && (
              <Link href={`/post/${circle.posts.id}`} className="font-semibold underline">
                Únete desde la publicación
              </Link>
            )}
          </p>
        )}
        {isMember && !messages.length && (
          <p className="py-10 text-center text-sm text-gray-400">
            Arranca la conversación: ¿qué hace falta, quién puede y cuándo?
          </p>
        )}
        {messages.map((m, i) => {
          const mine = m.user_id === user?.id;
          const author = memberMap.get(m.user_id);
          const showName = !mine && messages[i - 1]?.user_id !== m.user_id;
          return (
            <div key={m.id} className={clsx("flex items-end gap-2", mine && "justify-end")}>
              {!mine && (
                <div className="w-7">
                  {showName && <Avatar name={author?.full_name ?? "?"} url={author?.avatar_url} size={28} />}
                </div>
              )}
              <div
                className={clsx(
                  "max-w-[75%] rounded-2xl px-3.5 py-2 text-sm",
                  mine ? "rounded-br-md bg-pulso-500 text-white" : "rounded-bl-md bg-white ring-1 ring-gray-200",
                )}
              >
                {showName && <p className="mb-0.5 text-xs font-semibold text-pulso-600">{author?.full_name ?? "Vecino"}</p>}
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p className={clsx("mt-0.5 text-right text-[10px]", mine ? "text-white/70" : "text-gray-400")}>
                  {new Date(m.created_at).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      <form onSubmit={send} className="flex gap-2 border-t border-gray-200 bg-white p-3">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={1000}
          disabled={expired || !isMember}
          placeholder={expired ? "Este círculo se disolvió" : "Escribe un mensaje…"}
          className="flex-1 rounded-full bg-gray-100 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-pulso-400 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={!text.trim() || sending || expired || !isMember}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-pulso-500 text-white disabled:opacity-40"
          aria-label="Enviar"
        >
          <Send size={18} />
        </button>
      </form>
    </div>
  );
}
