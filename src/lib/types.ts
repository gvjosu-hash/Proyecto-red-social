export type PostType = "alerta" | "ayuda" | "recomendacion" | "trueque" | "convocatoria";
export type PostStatus = "activa" | "resuelta";
export type SortMode = "relevancia" | "cercania" | "recientes";
export const RADII = [1, 3, 5, 10, 15] as const;
export type RadiusKm = (typeof RADII)[number];

export interface Profile {
  id: string;
  full_name: string;
  avatar_url: string | null;
  bio: string | null;
  neighborhood: string | null;
  city: string | null;
  reputation: number;
  radius_km: RadiusKm;
  created_at: string;
}

export interface NodeItem {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  icon: string;
  color: string;
}

export interface FeedPost {
  id: string;
  author_id: string;
  type: PostType;
  title: string;
  body: string | null;
  media_url: string | null;
  media_type: "image" | "video" | null;
  is_live_capture: boolean;
  lat: number;
  lng: number;
  address: string | null;
  node_id: string | null;
  node_name: string | null;
  node_icon: string | null;
  node_slug: string | null;
  event_at: string | null;
  expires_at: string | null;
  status: PostStatus;
  confirm_count: number;
  useful_count: number;
  created_at: string;
  author_name: string;
  author_avatar: string | null;
  author_reputation: number;
  author_neighborhood: string | null;
  my_confirmed: boolean;
  my_useful: boolean;
  circle_id: string | null;
  distance_m?: number;
  score?: number;
}

export interface Message {
  id: string;
  circle_id: string;
  user_id: string;
  body: string;
  created_at: string;
}
