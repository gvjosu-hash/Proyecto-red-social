"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { Circle, MapContainer, Marker, Popup, TileLayer, useMap, useMapEvents } from "react-leaflet";
import Link from "next/link";
import { useEffect } from "react";
import { POST_TYPES } from "@/lib/constants";
import { formatDistance, timeAgo } from "@/lib/format";
import type { FeedPost } from "@/lib/types";
import type { LatLng } from "./AppProvider";

const TILE_URL = "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png";
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';

function postIcon(post: FeedPost) {
  const t = POST_TYPES[post.type];
  const live = post.is_live_capture ? '<span class="pulso-marker-live"></span>' : "";
  return L.divIcon({
    className: "",
    html: `<div class="pulso-marker" style="--c:${t.marker}">${live}<span>${t.emoji}</span></div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 36],
    popupAnchor: [0, -34],
  });
}

const meIcon = L.divIcon({
  className: "",
  html: '<div class="pulso-me"><span></span></div>',
  iconSize: [22, 22],
  iconAnchor: [11, 11],
});

const pickIcon = L.divIcon({
  className: "",
  html: '<div class="pulso-marker" style="--c:#14151a"><span>📌</span></div>',
  iconSize: [36, 36],
  iconAnchor: [18, 36],
});

function FitRadius({ center, radiusKm }: { center: LatLng; radiusKm: number }) {
  const map = useMap();
  useEffect(() => {
    const bounds = L.latLng(center.lat, center.lng).toBounds(radiusKm * 2000);
    map.invalidateSize();
    map.fitBounds(bounds, { padding: [16, 16], animate: false });
  }, [map, center.lat, center.lng, radiusKm]);
  return null;
}

export default function MapView({
  center,
  radiusKm,
  posts = [],
  className = "h-full w-full",
  me = true,
}: {
  center: LatLng;
  radiusKm: number;
  posts?: FeedPost[];
  className?: string;
  /** Dibuja el radio y el punto "estás aquí" en el centro */
  me?: boolean;
}) {
  return (
    <MapContainer center={[center.lat, center.lng]} zoom={14} zoomSnap={0.25} className={className} zoomControl={false}>
      <TileLayer url={TILE_URL} attribution={ATTRIBUTION} />
      <FitRadius center={center} radiusKm={radiusKm} />
      {me && (
        <>
          <Circle
            center={[center.lat, center.lng]}
            radius={radiusKm * 1000}
            pathOptions={{ color: "#ff3b2a", weight: 1.5, fillColor: "#ff3b2a", fillOpacity: 0.06 }}
          />
          <Marker position={[center.lat, center.lng]} icon={meIcon} />
        </>
      )}
      {posts.map((p) => (
        <Marker key={p.id} position={[p.lat, p.lng]} icon={postIcon(p)}>
          <Popup>
            <div className="w-52">
              <p className="text-xs text-gray-500">
                {POST_TYPES[p.type].emoji} {POST_TYPES[p.type].label} · {timeAgo(p.created_at)} · {formatDistance(p.distance_m)}
              </p>
              <p className="mt-1 font-semibold leading-snug">{p.title}</p>
              <p className="mt-1 text-xs text-gray-500">
                ✅ {p.confirm_count} · 💡 {p.useful_count}
              </p>
              <Link href={`/post/${p.id}`} className="mt-2 inline-block text-sm font-semibold text-pulso-600">
                Ver publicación →
              </Link>
            </div>
          </Popup>
        </Marker>
      ))}
    </MapContainer>
  );
}

function ClickToPick({ onPick }: { onPick: (p: LatLng) => void }) {
  useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  return null;
}

export function LocationPickerMap({
  value,
  onChange,
  className = "h-56 w-full",
}: {
  value: LatLng;
  onChange: (p: LatLng) => void;
  className?: string;
}) {
  return (
    <MapContainer center={[value.lat, value.lng]} zoom={16} className={className}>
      <TileLayer url={TILE_URL} attribution={ATTRIBUTION} />
      <ClickToPick onPick={onChange} />
      <Marker
        position={[value.lat, value.lng]}
        icon={pickIcon}
        draggable
        eventHandlers={{
          dragend: (e) => {
            const ll = (e.target as L.Marker).getLatLng();
            onChange({ lat: ll.lat, lng: ll.lng });
          },
        }}
      />
    </MapContainer>
  );
}
