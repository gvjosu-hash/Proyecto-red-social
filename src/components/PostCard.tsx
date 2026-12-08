"use client";

import Link from "next/link";
import { CalendarClock, Radio, MapPin, CheckCheck } from "lucide-react";
import { Avatar } from "./ui/Avatar";
import { TypeBadge } from "./TypeBadge";
import { ConfirmButtons } from "./ConfirmButtons";
import { formatDateTime, formatDistance, timeAgo } from "@/lib/format";
import type { FeedPost } from "@/lib/types";

export function PostCard({ post }: { post: FeedPost }) {
  return (
    <article className="overflow-hidden rounded-2xl bg-white ring-1 ring-gray-200">
      <Link href={`/post/${post.id}`} className="block">
        <header className="flex items-center gap-3 px-4 pt-4">
          <Avatar name={post.author_name} url={post.author_avatar} size={36} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{post.author_name}</p>
            <p className="flex items-center gap-1 text-xs text-gray-500">
              <span>{timeAgo(post.created_at)}</span>
              {post.distance_m != null && (
                <>
                  <span>·</span>
                  <MapPin size={11} />
                  <span>{formatDistance(post.distance_m)}</span>
                </>
              )}
            </p>
          </div>
          <TypeBadge type={post.type} />
        </header>

        <div className="px-4 pb-3 pt-3">
          <h3 className="font-semibold leading-snug">
            {post.status === "resuelta" && (
              <span className="mr-1.5 inline-flex items-center gap-0.5 rounded bg-gray-100 px-1.5 text-xs font-medium text-gray-600 align-middle">
                <CheckCheck size={12} /> Resuelta
              </span>
            )}
            {post.title}
          </h3>
          {post.body && <p className="mt-1 line-clamp-3 text-sm text-gray-600">{post.body}</p>}
          <div className="mt-2 flex flex-wrap gap-2 text-xs text-gray-500">
            {post.node_name && (
              <span className="rounded-full bg-gray-100 px-2 py-0.5">
                {post.node_icon} {post.node_name}
              </span>
            )}
            {post.event_at && (
              <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-violet-700">
                <CalendarClock size={12} /> {formatDateTime(post.event_at)}
              </span>
            )}
          </div>
        </div>

        {post.media_url && (
          <div className="relative bg-black">
            {post.media_type === "video" ? (
              <video src={post.media_url} className="max-h-[420px] w-full object-cover" muted playsInline loop autoPlay />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={post.media_url} alt={post.title} className="max-h-[420px] w-full object-cover" loading="lazy" />
            )}
            {post.is_live_capture && (
              <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-pulso-500 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white shadow">
                <Radio size={12} /> En vivo
              </span>
            )}
          </div>
        )}
      </Link>

      <footer className="flex items-center justify-between gap-2 px-4 py-3">
        <ConfirmButtons post={post} />
        {post.circle_id && <span className="text-xs text-gray-400">💬 Círculo activo</span>}
      </footer>
    </article>
  );
}
