"use client";

import { useMemo, useState } from "react";
import clsx from "clsx";
import { useApp } from "@/components/AppProvider";
import { LocationGate } from "@/components/LocationGate";
import { ZoneBar } from "@/components/ZoneBar";
import { MapView } from "@/components/Maps";
import { useNearbyPosts } from "@/hooks/useNearbyPosts";
import { POST_TYPES, POST_TYPE_LIST } from "@/lib/constants";
import type { PostType } from "@/lib/types";

export default function MapaPage() {
  const { location, radius } = useApp();
  const [type, setType] = useState<PostType | null>(null);
  const types = useMemo(() => (type ? [type] : null), [type]);
  const { posts } = useNearbyPosts({ types, limit: 100 });

  return (
    <div className="flex h-[calc(100dvh-6rem)] flex-col">
      <header className="space-y-2 border-b border-gray-200 bg-white px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <ZoneBar />
        <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 no-scrollbar">
          {POST_TYPE_LIST.map((t) => (
            <button
              key={t}
              onClick={() => setType(type === t ? null : t)}
              className={clsx(
                "shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ring-1",
                type === t ? "bg-ink text-white ring-ink" : "bg-white text-gray-600 ring-gray-200",
              )}
            >
              {POST_TYPES[t].emoji} {POST_TYPES[t].label}
            </button>
          ))}
        </div>
      </header>
      <LocationGate>
        <div className="relative flex-1">
          {location && <MapView center={location} radiusKm={radius} posts={posts} />}
          <div className="pointer-events-none absolute bottom-3 left-3 z-[500] rounded-full bg-white/95 px-3 py-1.5 text-xs font-semibold shadow">
            {posts.length} {posts.length === 1 ? "publicación" : "publicaciones"} en {radius} km
          </div>
        </div>
      </LocationGate>
    </div>
  );
}
