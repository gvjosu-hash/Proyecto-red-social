import type { PostType } from "./types";

export const POST_TYPES: Record<
  PostType,
  { label: string; emoji: string; description: string; badge: string; marker: string }
> = {
  alerta: {
    label: "Alerta",
    emoji: "🚨",
    description: "Algo que tus vecinos deben saber ya",
    badge: "bg-red-100 text-red-700 ring-red-200",
    marker: "#ef4444",
  },
  ayuda: {
    label: "Ayuda",
    emoji: "🙋",
    description: "Pide o ofrece una mano",
    badge: "bg-orange-100 text-orange-700 ring-orange-200",
    marker: "#f97316",
  },
  recomendacion: {
    label: "Recomendación",
    emoji: "⭐",
    description: "Un lugar o servicio que vale la pena",
    badge: "bg-amber-100 text-amber-800 ring-amber-200",
    marker: "#f59e0b",
  },
  trueque: {
    label: "Trueque",
    emoji: "🔄",
    description: "Intercambia sin dinero",
    badge: "bg-emerald-100 text-emerald-700 ring-emerald-200",
    marker: "#10b981",
  },
  convocatoria: {
    label: "Convocatoria",
    emoji: "📣",
    description: "Reúne gente para hacer algo",
    badge: "bg-violet-100 text-violet-700 ring-violet-200",
    marker: "#8b5cf6",
  },
};

export const POST_TYPE_LIST = Object.keys(POST_TYPES) as PostType[];
