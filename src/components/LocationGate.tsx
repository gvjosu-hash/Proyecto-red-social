"use client";

import { useApp } from "./AppProvider";
import { Button } from "./ui/Button";
import type { ReactNode } from "react";

/** Muestra su contenido solo cuando hay ubicación; si no, explica y la pide. */
export function LocationGate({ children }: { children: ReactNode }) {
  const { location, locationStatus, requestLocation } = useApp();
  if (location) return <>{children}</>;
  return (
    <div className="mx-4 mt-6 rounded-2xl bg-white p-6 text-center ring-1 ring-gray-200">
      <div className="relative mx-auto mb-4 flex h-16 w-16 items-center justify-center">
        <span className="absolute inset-0 animate-pulse_ring rounded-full bg-pulso-400" />
        <span className="relative text-3xl">📍</span>
      </div>
      <h2 className="text-lg font-semibold">Pulso funciona con tu ubicación</h2>
      <p className="mt-1 text-sm text-gray-500">
        Solo ves lo que pasa dentro de tu radio. Tu ubicación exacta nunca se muestra a otros vecinos.
      </p>
      {locationStatus === "denied" && (
        <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
          El permiso fue bloqueado. Habilítalo en la configuración del navegador para este sitio y vuelve a intentar.
        </p>
      )}
      {locationStatus === "unsupported" && (
        <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">Tu navegador no soporta geolocalización.</p>
      )}
      <Button className="mt-5 w-full" onClick={requestLocation} loading={locationStatus === "pending"}>
        Compartir mi ubicación
      </Button>
    </div>
  );
}
