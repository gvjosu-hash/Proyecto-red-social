"use client";

import { MapPin, Crosshair, Loader2 } from "lucide-react";
import clsx from "clsx";
import { useApp } from "./AppProvider";
import { RADII, type RadiusKm } from "@/lib/types";

export function ZoneBar() {
  const { radius, setRadius, locationStatus, requestLocation, location, profile } = useApp();
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <button
          onClick={requestLocation}
          className="flex min-w-0 items-center gap-1.5 text-sm text-gray-600"
          title="Actualizar mi ubicación"
        >
          {locationStatus === "pending" ? (
            <Loader2 size={16} className="animate-spin text-pulso-500" />
          ) : location ? (
            <MapPin size={16} className="text-pulso-500" />
          ) : (
            <Crosshair size={16} className="text-gray-400" />
          )}
          <span className="truncate">
            {location
              ? profile?.neighborhood || profile?.city
                ? `${profile.neighborhood ?? ""}${profile.neighborhood && profile.city ? ", " : ""}${profile.city ?? ""}`
                : "Tu zona actual"
              : locationStatus === "denied"
                ? "Ubicación bloqueada"
                : "Activar ubicación"}
          </span>
        </button>
        <span className="shrink-0 text-xs text-gray-400">Radio</span>
      </div>
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
        {RADII.map((r) => (
          <button
            key={r}
            onClick={() => setRadius(r as RadiusKm)}
            className={clsx(
              "flex-1 rounded-full px-3 py-1.5 text-xs font-semibold ring-1 transition",
              radius === r ? "bg-ink text-white ring-ink" : "bg-white text-gray-600 ring-gray-200",
            )}
          >
            {r} km
          </button>
        ))}
      </div>
    </div>
  );
}
