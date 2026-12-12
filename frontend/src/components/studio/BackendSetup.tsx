"use client";

import { PlugZap, ServerOff } from "lucide-react";
import { useState } from "react";
import { API_URL, setApiUrl } from "@/lib/api";
import { useStudio } from "@/lib/store";
import { Button } from "@/components/ui/button";

/**
 * Se muestra cuando el navegador no llega al backend: explica por qué (p. ej.
 * "localhost" en un móvil es el propio móvil) y permite indicar otra URL sin
 * recompilar el frontend.
 */
export function BackendSetup() {
  const init = useStudio((s) => s.init);
  const [url, setUrl] = useState(API_URL);
  const [testing, setTesting] = useState(false);
  const isLocal = /localhost|127\.0\.0\.1/.test(API_URL);
  const mixed = typeof window !== "undefined" && window.location.protocol === "https:" && API_URL.startsWith("http:");

  const connect = async () => {
    setTesting(true);
    setApiUrl(url);
    useStudio.setState({ error: null });
    await init();
    setTesting(false);
  };

  return (
    <div className="flex h-full min-w-0 items-center justify-center overflow-y-auto p-4 sm:p-6">
      <div className="w-full min-w-0 max-w-md space-y-5 break-words rounded-2xl bg-white/[0.03] p-6 ring-1 ring-white/[0.08]">
        <div className="flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-xl bg-amber-500/10 text-amber-300 ring-1 ring-amber-400/20">
            <ServerOff className="size-5" />
          </div>
          <div>
            <h2 className="font-semibold">No hay conexión con el servidor de IA</h2>
            <p className="text-xs text-muted-foreground">La interfaz funciona, pero el face swap se hace en el backend.</p>
          </div>
        </div>
        <ul className="space-y-2 [&_code]:break-all text-xs leading-relaxed text-muted-foreground">
          <li>
            Ahora intenta conectar con <code className="rounded bg-white/10 px-1 text-foreground">{API_URL}</code>.
          </li>
          {isLocal && (
            <li>
              <b className="text-foreground">«localhost» es este mismo dispositivo.</b> Desde el móvil (o desde una web publicada) no llega a tu ordenador: usa la IP de tu ordenador en la misma Wi-Fi
              (p. ej. <code className="text-foreground">http://192.168.1.20:8000</code>) o la URL pública del servidor.
            </li>
          )}
          {mixed && (
            <li>
              <b className="text-foreground">Esta página es HTTPS:</b> el navegador bloquea un backend <code>http://</code>. El servidor necesita HTTPS (un dominio, o un túnel como Cloudflare Tunnel).
            </li>
          )}
          <li>El servidor necesita Python y los modelos (~1,3 GB; mejor con GPU). Vercel solo publica esta interfaz, no puede ejecutar el backend.</li>
        </ul>
        <div className="space-y-2">
          <label className="text-xs text-muted-foreground" htmlFor="api-url">
            URL del backend
          </label>
          <div className="flex gap-2">
            <input
              id="api-url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://mi-servidor.com"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              className="h-9 min-w-0 flex-1 rounded-lg bg-white/[0.04] px-3 text-sm ring-1 ring-inset ring-white/10 focus:outline-none focus:ring-violet-400/50"
            />
            <Button variant="glow" onClick={connect} disabled={testing || !url.trim()}>
              <PlugZap /> {testing ? "Probando…" : "Conectar"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
