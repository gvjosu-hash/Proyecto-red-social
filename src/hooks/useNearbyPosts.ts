"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useApp } from "@/components/AppProvider";
import type { FeedPost, PostType, SortMode } from "@/lib/types";

export function useNearbyPosts({
  types,
  nodeIds,
  sort = "relevancia",
  limit = 50,
  live = true,
}: {
  types?: PostType[] | null;
  nodeIds?: string[] | null;
  sort?: SortMode;
  limit?: number;
  live?: boolean;
}) {
  const supabase = createClient();
  const { location, radius } = useApp();
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState(0);

  const typesKey = types?.join(",") ?? "";
  const nodesKey = nodeIds?.join(",") ?? "";

  const load = useCallback(async () => {
    if (!location) return;
    setLoading(true);
    const { data, error } = await supabase.rpc("nearby_posts", {
      p_lat: location.lat,
      p_lng: location.lng,
      p_radius_km: radius,
      p_types: typesKey ? typesKey.split(",") : null,
      p_node_ids: nodesKey ? nodesKey.split(",") : null,
      p_sort: sort,
      p_limit: limit,
    });
    setError(error ? error.message : null);
    setPosts((data as FeedPost[]) ?? []);
    setFresh(0);
    setLoading(false);
  }, [supabase, location, radius, typesKey, nodesKey, sort, limit]);

  useEffect(() => {
    load();
  }, [load]);

  // Realtime: avisa cuando entran publicaciones nuevas (no reordena el feed solo)
  useEffect(() => {
    if (!live) return;
    const channel = supabase
      .channel("posts-feed")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "posts" }, () => setFresh((n) => n + 1))
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, live]);

  return { posts, loading, error, reload: load, fresh };
}
