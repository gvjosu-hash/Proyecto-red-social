"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Camera, ImagePlus, Radio, Trash2, MapPin } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useApp, type LatLng } from "@/components/AppProvider";
import { LocationGate } from "@/components/LocationGate";
import { CameraCapture, type CapturedMedia } from "@/components/CameraCapture";
import { LocationPickerMap } from "@/components/Maps";
import { Button } from "@/components/ui/Button";
import { Input, Label, Select, Textarea } from "@/components/ui/Field";
import { POST_TYPES, POST_TYPE_LIST } from "@/lib/constants";
import type { NodeItem, PostType } from "@/lib/types";

const EXPIRY_OPTIONS = [
  { value: "", label: "Automática según el tipo" },
  { value: "6", label: "6 horas" },
  { value: "24", label: "24 horas" },
  { value: "72", label: "3 días" },
  { value: "168", label: "1 semana" },
  { value: "720", label: "30 días" },
];

export default function NuevaPage() {
  const supabase = createClient();
  const router = useRouter();
  const { user, location } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);

  const [type, setType] = useState<PostType>("alerta");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [nodeId, setNodeId] = useState("");
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [eventAt, setEventAt] = useState("");
  const [expiryHours, setExpiryHours] = useState("");
  const [address, setAddress] = useState("");
  const [point, setPoint] = useState<LatLng | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [media, setMedia] = useState<CapturedMedia | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase
      .from("nodes")
      .select("*")
      .order("name")
      .then(({ data }: { data: NodeItem[] | null }) => setNodes(data ?? []));
  }, [supabase]);

  useEffect(() => {
    if (location && !point) setPoint(location);
  }, [location, point]);

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 25 * 1024 * 1024) {
      setError("El archivo supera los 25 MB.");
      return;
    }
    setMedia({ blob: f, kind: f.type.startsWith("video") ? "video" : "image", live: false, previewUrl: URL.createObjectURL(f) });
    e.target.value = "";
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !point) return;
    if (type === "convocatoria" && !eventAt) {
      setError("Las convocatorias necesitan fecha y hora.");
      return;
    }
    setSaving(true);
    setError(null);

    let mediaUrl: string | null = null;
    if (media) {
      const ext = media.blob.type.includes("png")
        ? "png"
        : media.blob.type.includes("webp")
          ? "webp"
          : media.blob.type.includes("mp4")
            ? "mp4"
            : media.blob.type.includes("webm")
              ? "webm"
              : "jpg";
      const path = `${user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("media")
        .upload(path, media.blob, { contentType: media.blob.type || "image/jpeg", upsert: false });
      if (upErr) {
        setError(`No pudimos subir el archivo: ${upErr.message}`);
        setSaving(false);
        return;
      }
      mediaUrl = supabase.storage.from("media").getPublicUrl(path).data.publicUrl;
    }

    const { data, error: rpcErr } = await supabase.rpc("create_post", {
      p_type: type,
      p_title: title.trim(),
      p_body: body.trim() || null,
      p_lat: point.lat,
      p_lng: point.lng,
      p_address: address.trim() || null,
      p_media_url: mediaUrl,
      p_media_type: media?.kind ?? null,
      p_is_live_capture: media?.live ?? false,
      p_node_id: nodeId || null,
      p_event_at: eventAt ? new Date(eventAt).toISOString() : null,
      p_expires_at: expiryHours ? new Date(Date.now() + Number(expiryHours) * 3600_000).toISOString() : null,
    });

    if (rpcErr) {
      setError(rpcErr.message);
      setSaving(false);
      return;
    }
    router.replace(`/post/${data}`);
  }

  return (
    <>
      {cameraOpen && (
        <CameraCapture
          onClose={() => setCameraOpen(false)}
          onCapture={(m) => {
            setMedia(m);
            setCameraOpen(false);
          }}
        />
      )}
      <header className="px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))]">
        <h1 className="text-xl font-extrabold">Publicar en tu zona</h1>
        <p className="text-sm text-gray-500">¿Qué necesitan saber o hacer tus vecinos?</p>
      </header>

      <LocationGate>
        <form onSubmit={submit} className="space-y-5 p-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {POST_TYPE_LIST.map((t) => (
              <button
                type="button"
                key={t}
                onClick={() => setType(t)}
                className={clsx(
                  "rounded-xl p-3 text-left ring-1 transition",
                  type === t ? "bg-pulso-50 ring-2 ring-pulso-500" : "bg-white ring-gray-200",
                )}
              >
                <div className="text-xl">{POST_TYPES[t].emoji}</div>
                <div className="mt-1 text-sm font-semibold">{POST_TYPES[t].label}</div>
                <div className="text-[11px] leading-tight text-gray-500">{POST_TYPES[t].description}</div>
              </button>
            ))}
          </div>

          {/* Media: la cámara en vivo es la opción principal */}
          <div>
            <Label hint="Lo capturado en vivo tiene prioridad">Foto o video</Label>
            {media ? (
              <div className="relative overflow-hidden rounded-2xl bg-black">
                {media.kind === "video" ? (
                  <video src={media.previewUrl} className="max-h-80 w-full object-contain" controls playsInline />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={media.previewUrl} alt="Vista previa" className="max-h-80 w-full object-contain" />
                )}
                <span
                  className={clsx(
                    "absolute left-3 top-3 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase text-white",
                    media.live ? "bg-pulso-500" : "bg-gray-700",
                  )}
                >
                  {media.live ? (
                    <>
                      <Radio size={12} /> En vivo
                    </>
                  ) : (
                    "De galería"
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setMedia(null)}
                  className="absolute right-3 top-3 rounded-full bg-black/60 p-2 text-white"
                  aria-label="Quitar"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-[2fr_1fr] gap-2">
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  className="flex flex-col items-center justify-center gap-1 rounded-2xl bg-ink py-6 text-white"
                >
                  <Camera size={26} />
                  <span className="text-sm font-semibold">Capturar en vivo</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="flex flex-col items-center justify-center gap-1 rounded-2xl bg-white py-6 text-gray-600 ring-1 ring-gray-200"
                >
                  <ImagePlus size={22} />
                  <span className="text-xs font-medium">Galería</span>
                </button>
                <input ref={fileRef} type="file" accept="image/*,video/mp4,video/webm" hidden onChange={onFile} />
              </div>
            )}
          </div>

          <label className="block">
            <Label hint={`${title.length}/120`}>Título</Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              minLength={3}
              maxLength={120}
              placeholder={
                type === "alerta"
                  ? "Ej: Corte de agua en toda la manzana"
                  : type === "ayuda"
                    ? "Ej: Necesito alguien que riegue mis plantas el finde"
                    : type === "recomendacion"
                      ? "Ej: La verdulería de la esquina tiene precios buenísimos"
                      : type === "trueque"
                        ? "Ej: Cambio bicicleta infantil por patines"
                        : "Ej: Limpieza de la plaza este sábado"
              }
            />
          </label>

          <label className="block">
            <Label>Detalle</Label>
            <Textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} placeholder="Cuenta lo necesario para actuar." />
          </label>

          {type === "convocatoria" && (
            <label className="block">
              <Label>¿Cuándo?</Label>
              <Input type="datetime-local" value={eventAt} onChange={(e) => setEventAt(e.target.value)} required />
            </label>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <Label>Nodo</Label>
              <Select value={nodeId} onChange={(e) => setNodeId(e.target.value)}>
                <option value="">Sin nodo</option>
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.icon} {n.name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block">
              <Label>Visible por</Label>
              <Select value={expiryHours} onChange={(e) => setExpiryHours(e.target.value)}>
                {EXPIRY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </label>
          </div>

          <div>
            <Label>Ubicación</Label>
            <div className="overflow-hidden rounded-2xl ring-1 ring-gray-200">
              {showPicker && point ? (
                <LocationPickerMap value={point} onChange={setPoint} />
              ) : (
                <button
                  type="button"
                  onClick={() => setShowPicker(true)}
                  className="flex w-full items-center gap-2 bg-white p-3 text-left text-sm"
                >
                  <MapPin size={18} className="text-pulso-500" />
                  <span className="flex-1">Tu ubicación actual</span>
                  <span className="text-xs font-semibold text-pulso-600">Ajustar en el mapa</span>
                </button>
              )}
              <Input
                className="rounded-none ring-0 focus:ring-0"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Referencia (opcional): esquina, plaza, comercio…"
                maxLength={140}
              />
            </div>
            {showPicker && <p className="mt-1 text-xs text-gray-400">Toca el mapa o arrastra el pin para mover el punto.</p>}
          </div>

          {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

          <Button type="submit" className="w-full py-3 text-base" loading={saving} disabled={!point}>
            Publicar {POST_TYPES[type].emoji}
          </Button>
        </form>
      </LocationGate>
    </>
  );
}
