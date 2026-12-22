// Ajustes de calidad, compartidos por todos los modos y guardados en el dispositivo.
import { useEffect, useState } from "react";

export interface Settings {
  /** 1 = rápida (128 px), 2 = alta (256 px) */
  boost: number;
  color: boolean;
  occlusion: boolean;
  glasses: boolean;
  sweat: boolean;
  /** cuánto toma la cara la forma de la del usuario (0 = la de la escena) */
  shape: number;
  /** animaciones: todos los fotogramas, la mitad, o según la duración */
  fluency: "auto" | "full" | "light";
  /** animaciones: mismo formato que el original o siempre GIF */
  animFormat: "same" | "gif";
}

const KEY = "mueca.settings";
const DEFAULTS: Settings = { boost: 1, color: true, occlusion: true, glasses: true, sweat: true, shape: 0.6, fluency: "auto", animFormat: "same" };

export function useSettings() {
  const [s, set] = useState<Settings>(() => {
    try {
      return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
    } catch {
      return DEFAULTS;
    }
  });
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(s)), [s]);
  const update = (patch: Partial<Settings>) => set((x) => ({ ...x, ...patch }));
  return [s, update] as const;
}

export const canEncodeWebp = (() => {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    return c.toDataURL("image/webp").startsWith("data:image/webp");
  } catch {
    return false;
  }
})();
