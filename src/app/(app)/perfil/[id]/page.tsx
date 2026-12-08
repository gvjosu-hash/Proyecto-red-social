"use client";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useApp } from "@/components/AppProvider";
import { ProfileView } from "@/components/profile/ProfileView";
import { Empty } from "@/components/ui/Empty";
import type { Profile } from "@/lib/types";

export default function PublicProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const supabase = createClient();
  const router = useRouter();
  const { user } = useApp();
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);

  useEffect(() => {
    if (user?.id === id) {
      router.replace("/perfil");
      return;
    }
    supabase
      .from("profiles")
      .select("*")
      .eq("id", id)
      .maybeSingle()
      .then(({ data }: { data: Profile | null }) => setProfile(data));
  }, [supabase, id, user, router]);

  if (profile === undefined) return <div className="m-4 h-64 animate-pulse rounded-2xl bg-gray-200" />;
  if (!profile) return <Empty icon="🫥" title="Perfil no encontrado" />;
  return <ProfileView profile={profile} isMe={false} />;
}
