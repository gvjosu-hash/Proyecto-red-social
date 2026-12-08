"use client";

import { Suspense, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Camera, LogOut, Pencil, Tags } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useApp } from "@/components/AppProvider";
import { ProfileView } from "@/components/profile/ProfileView";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Input, Label, Textarea } from "@/components/ui/Field";
import type { Profile } from "@/lib/types";

export default function MyProfilePage() {
  return (
    <Suspense>
      <MyProfile />
    </Suspense>
  );
}

function MyProfile() {
  const supabase = createClient();
  const router = useRouter();
  const params = useSearchParams();
  const { profile, refreshProfile, loading } = useApp();
  const [editing, setEditing] = useState(params.get("bienvenida") === "1");

  if (loading || !profile) return <div className="m-4 h-64 animate-pulse rounded-2xl bg-gray-200" />;

  async function logout() {
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  if (editing)
    return (
      <EditProfile
        profile={profile}
        welcome={params.get("bienvenida") === "1"}
        onDone={async () => {
          await refreshProfile();
          setEditing(false);
          router.replace("/perfil");
        }}
      />
    );

  return (
    <ProfileView
      profile={profile}
      isMe
      actions={
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => setEditing(true)}>
            <Pencil size={15} /> Editar perfil
          </Button>
          <Link
            href="/nodos"
            className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold ring-1 ring-gray-200"
          >
            <Tags size={15} /> Nodos
          </Link>
          <Button variant="ghost" onClick={logout} aria-label="Cerrar sesión">
            <LogOut size={16} />
          </Button>
        </div>
      }
    />
  );
}

function EditProfile({ profile, welcome, onDone }: { profile: Profile; welcome: boolean; onDone: () => void }) {
  const supabase = createClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState({
    full_name: profile.full_name ?? "",
    bio: profile.bio ?? "",
    neighborhood: profile.neighborhood ?? "",
    city: profile.city ?? "",
    avatar_url: profile.avatar_url,
  });
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { location } = useApp();

  async function uploadAvatar(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    const ext = file.type.split("/")[1] ?? "jpg";
    const path = `${profile.id}/avatar-${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from("media").upload(path, file, { contentType: file.type });
    if (error) setError(error.message);
    else setForm((f) => ({ ...f, avatar_url: supabase.storage.from("media").getPublicUrl(path).data.publicUrl }));
    setUploading(false);
  }

  /** Completa barrio/ciudad a partir de la ubicación (OpenStreetMap Nominatim). */
  async function detectZone() {
    if (!location) return;
    setLocating(true);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=es&lat=${location.lat}&lon=${location.lng}`,
      );
      const json = await res.json();
      const a = json.address ?? {};
      setForm((f) => ({
        ...f,
        neighborhood: a.suburb || a.neighbourhood || a.quarter || a.city_district || f.neighborhood,
        city: a.city || a.town || a.village || a.municipality || f.city,
      }));
    } catch {
      setError("No pudimos detectar tu zona. Escríbela a mano.");
    }
    setLocating(false);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const { error } = await supabase
      .from("profiles")
      .update({
        full_name: form.full_name.trim(),
        bio: form.bio.trim() || null,
        neighborhood: form.neighborhood.trim() || null,
        city: form.city.trim() || null,
        avatar_url: form.avatar_url,
      })
      .eq("id", profile.id);
    setSaving(false);
    if (error) setError(error.message);
    else onDone();
  }

  return (
    <form onSubmit={save} className="space-y-4 p-4 pt-[max(1rem,env(safe-area-inset-top))]">
      <h1 className="text-xl font-extrabold">{welcome ? "¡Bienvenido a Pulso! 👋" : "Editar perfil"}</h1>
      {welcome && <p className="text-sm text-gray-500">Cuéntale a tus vecinos quién eres y en qué zona te mueves.</p>}

      <div className="flex items-center gap-4">
        <button type="button" onClick={() => fileRef.current?.click()} className="relative">
          <Avatar name={form.full_name || "?"} url={form.avatar_url} size={80} />
          <span className="absolute -bottom-1 -right-1 rounded-full bg-ink p-1.5 text-white">
            {uploading ? <span className="block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" /> : <Camera size={14} />}
          </span>
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={uploadAvatar} />
        <p className="text-sm text-gray-500">Una foto real genera confianza en el barrio.</p>
      </div>

      <label className="block">
        <Label>Nombre</Label>
        <Input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required maxLength={60} />
      </label>
      <label className="block">
        <Label hint={`${form.bio.length}/160`}>Bio corta</Label>
        <Textarea
          value={form.bio}
          onChange={(e) => setForm({ ...form, bio: e.target.value })}
          maxLength={160}
          className="min-h-[72px]"
          placeholder="Ej: Vecina de la plaza, tengo herramientas para prestar."
        />
      </label>
      <div>
        <div className="flex items-baseline justify-between">
          <Label>Zona aproximada</Label>
          {location && (
            <button type="button" onClick={detectZone} className="text-xs font-semibold text-pulso-600" disabled={locating}>
              {locating ? "Detectando…" : "Detectar con mi ubicación"}
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Input value={form.neighborhood} onChange={(e) => setForm({ ...form, neighborhood: e.target.value })} placeholder="Barrio" maxLength={60} />
          <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="Ciudad" maxLength={60} />
        </div>
        <p className="mt-1 text-xs text-gray-400">Es lo único de tu ubicación que ven otros vecinos.</p>
      </div>

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        {!welcome && (
          <Button type="button" variant="secondary" onClick={onDone}>
            Cancelar
          </Button>
        )}
        <Button type="submit" className="flex-1" loading={saving}>
          Guardar
        </Button>
      </div>
    </form>
  );
}
