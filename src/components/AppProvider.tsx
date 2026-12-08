"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import type { Profile, RadiusKm } from "@/lib/types";

export type LatLng = { lat: number; lng: number };
type LocationStatus = "idle" | "pending" | "granted" | "denied" | "unsupported";

interface AppState {
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  refreshProfile: () => Promise<void>;
  location: LatLng | null;
  locationStatus: LocationStatus;
  requestLocation: () => void;
  setManualLocation: (loc: LatLng) => void;
  radius: RadiusKm;
  setRadius: (r: RadiusKm) => void;
}

const AppContext = createContext<AppState | null>(null);
const LOC_KEY = "pulso:last-location";

export function AppProvider({ children }: { children: ReactNode }) {
  const supabase = createClient();
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [location, setLocation] = useState<LatLng | null>(null);
  const [locationStatus, setLocationStatus] = useState<LocationStatus>("idle");
  const [radius, setRadiusState] = useState<RadiusKm>(3);

  const loadProfile = useCallback(
    async (uid: string) => {
      const { data } = await supabase.from("profiles").select("*").eq("id", uid).single();
      if (data) {
        setProfile(data as Profile);
        setRadiusState((data as Profile).radius_km);
      }
    },
    [supabase],
  );

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }: { data: { user: User | null } }) => {
      setUser(data.user);
      if (data.user) await loadProfile(data.user.id);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event: string, session: { user: User } | null) => {
      setUser(session?.user ?? null);
      if (session?.user) loadProfile(session.user.id);
      else setProfile(null);
    });
    return () => sub.subscription.unsubscribe();
  }, [supabase, loadProfile]);

  const persistLocation = useCallback(
    (loc: LatLng) => {
      setLocation(loc);
      try {
        localStorage.setItem(LOC_KEY, JSON.stringify(loc));
      } catch {}
      supabase.rpc("update_my_location", { p_lat: loc.lat, p_lng: loc.lng }).then(() => {});
    },
    [supabase],
  );

  const requestLocation = useCallback(() => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setLocationStatus("unsupported");
      return;
    }
    setLocationStatus("pending");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocationStatus("granted");
        persistLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => setLocationStatus("denied"),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  }, [persistLocation]);

  // Al entrar: usa la última ubicación conocida y pide la actual
  useEffect(() => {
    try {
      const cached = localStorage.getItem(LOC_KEY);
      if (cached) setLocation(JSON.parse(cached));
    } catch {}
    if (!user) return;
    requestLocation();
  }, [user, requestLocation]);

  const setRadius = useCallback(
    (r: RadiusKm) => {
      setRadiusState(r);
      if (user) supabase.from("profiles").update({ radius_km: r }).eq("id", user.id).then(() => {});
    },
    [supabase, user],
  );

  const refreshProfile = useCallback(async () => {
    if (user) await loadProfile(user.id);
  }, [user, loadProfile]);

  return (
    <AppContext.Provider
      value={{
        user,
        profile,
        loading,
        refreshProfile,
        location,
        locationStatus,
        requestLocation,
        setManualLocation: (loc) => {
          setLocationStatus("granted");
          persistLocation(loc);
        },
        radius,
        setRadius,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp debe usarse dentro de <AppProvider>");
  return ctx;
}
