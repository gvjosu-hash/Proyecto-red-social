"use client";

import dynamic from "next/dynamic";

const Loading = () => <div className="flex h-full w-full items-center justify-center bg-gray-100 text-sm text-gray-400">Cargando mapa…</div>;

export const MapView = dynamic(() => import("./MapView"), { ssr: false, loading: Loading });
export const LocationPickerMap = dynamic(() => import("./MapView").then((m) => m.LocationPickerMap), {
  ssr: false,
  loading: Loading,
});
