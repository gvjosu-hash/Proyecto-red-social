# Pulso · Red social hiperlocal de acción

Pulso muestra **lo que pasa cerca para que puedas actuar**: alertas, pedidos de ayuda, recomendaciones, trueques y convocatorias, ordenados por **proximidad e intención**, no por engagement.

| Principio | Cómo está implementado |
|---|---|
| Feed por proximidad + intención | RPC `nearby_posts` (PostGIS `ST_DWithin`) con radio de 1/3/5/10/15 km y puntaje por cercanía, frescura, validación, captura en vivo y urgencia por tipo |
| Confirmo / Útil en vez de "Me gusta" | Tabla `confirmations`. Un trigger mantiene los contadores y la reputación (+1 / +2). No se puede validar lo propio |
| Reputación por utilidad | `profiles.reputation`, que solo pueden modificar las funciones del sistema, con niveles (Nuevo → Referente) |
| Prioridad a lo capturado en vivo | Cámara con MediaDevices API (foto y video de hasta 15 s); marca "En vivo" y +12 de puntaje. Desde la galería se puede publicar, pero sin la marca |
| Nodos de interés, no seguir personas | 10 nodos sembrados; te unes y filtras el feed con "Solo mis nodos" |
| Círculos efímeros | Chat privado por publicación (Supabase Realtime) que expira según la publicación o el evento. `purge_expired_circles()` los borra |
| Privacidad de ubicación | La ubicación exacta del usuario está en `user_locations` (solo la ve el dueño). Otros vecinos solo ven el barrio y la ciudad |

## Stack

- **Next.js 15** (App Router) + TypeScript + Tailwind CSS
- **Supabase**: Auth (email y Google), Postgres + PostGIS, Storage (bucket `media`), Realtime
- **Leaflet** (react-leaflet) con tiles de CARTO/OSM: no necesita API key
- **PWA**: `manifest.webmanifest`, service worker (`public/sw.js`) con página offline e íconos maskable
- Listo para **Vercel**

## Puesta en marcha

### 1. Supabase en la nube

1. Crea un proyecto en [supabase.com](https://supabase.com).
2. En **SQL Editor**, ejecuta `supabase/migrations/0001_pulso_init.sql`. También puedes usar `npx supabase link --project-ref <ref> && npx supabase db push`.
3. **Auth → URL Configuration**:
   - Site URL: `https://tu-dominio.vercel.app`
   - Redirect URLs: `https://tu-dominio.vercel.app/auth/callback` y `http://localhost:3000/auth/callback`
4. **Auth → Providers → Google**: activa el proveedor y pega el Client ID y el Secret de Google Cloud. En Google Cloud, el redirect autorizado es `https://<ref>.supabase.co/auth/v1/callback`.
5. Opcional: limpieza automática de círculos con `pg_cron`:
   ```sql
   select cron.schedule('purge-circles', '0 * * * *', 'select public.purge_expired_circles()');
   ```

### 2. Variables de entorno

```bash
cp .env.example .env.local
# NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, NEXT_PUBLIC_SITE_URL
```

### 3. Desarrollo

```bash
npm install
npm run dev        # http://localhost:3000
```

> La cámara y la geolocalización requieren **HTTPS** en el celular. En local funcionan en `localhost`. Para probar en el teléfono, usa `next dev --experimental-https` o un túnel.

### Supabase local (opcional, con Docker)

```bash
npx supabase start          # aplica la migración y supabase/seed.sql
npx supabase status         # copia API URL y anon key a .env.local
```

El seed crea 3 vecinos demo (`lucia@pulso.test`, `mateo@pulso.test` y `carla@pulso.test`, contraseña `pulso123`) y 8 publicaciones alrededor del Obelisco (Buenos Aires). Para verlas en otra ciudad, cambia `v_lat` y `v_lng` en el seed.

### Despliegue en Vercel

Importa el repositorio, define las tres variables de entorno y despliega. No hace falta configurar nada más.

## Estructura

```
src/
  app/
    login/                 Login / registro (email + Google)
    auth/callback/         Intercambio de código OAuth / confirmación
    (app)/                 Zona autenticada (AppProvider + navegación inferior)
      feed/                Feed por radio, filtro por tipo, orden y nodos; aviso realtime
      mapa/                Mapa con radio y marcadores por tipo
      nueva/               Crear publicación: cámara en vivo, ubicación ajustable, nodo, caducidad
      post/[id]/           Detalle, Confirmo/Útil, círculo, resolver/eliminar
      circulos/            Mis círculos activos y disueltos
      circulos/[id]/       Chat efímero en tiempo real
      nodos/               Unirse a nodos de interés
      perfil/              Mi perfil (editar, avatar, zona) · /perfil/[id] público
    offline/               Fallback del service worker
  components/              AppProvider (sesión, ubicación, radio), CameraCapture, MapView, PostCard…
  hooks/useNearbyPosts.ts  Llamada a la RPC + suscripción realtime
  lib/                     Clientes Supabase (browser/server/middleware), tipos, formato
  middleware.ts            Refresca la sesión y protege las rutas
supabase/
  migrations/0001_pulso_init.sql   Esquema, RLS, triggers, RPCs, storage, realtime
  seed.sql                         Datos demo
```

## Modelo de datos (resumen)

- `profiles`: nombre, avatar, bio, barrio, ciudad, reputación y radio preferido
- `user_locations`: ubicación exacta (privada)
- `posts`: tipo, título, cuerpo, media, `is_live_capture`, `geography(point)`, nodo, `event_at`, `expires_at`, estado y contadores
- `confirmations`: (`post_id`, `user_id`, `kind`), donde `kind` es `confirmo` o `util`
- `nodes` y `node_members`
- `circles` (1 por post, con `expires_at`), `circle_members` y `messages`

RPCs: `update_my_location`, `nearby_posts`, `create_post` (con caducidad por defecto según el tipo), `join_circle` y `purge_expired_circles`.

Caducidad por defecto: alerta 24 h · ayuda 7 días · trueque 14 días · convocatoria 6 h después del evento · recomendación sin vencimiento.

## Scripts

- `npm run dev` / `build` / `start`
- `npm run typecheck`
- `node scripts/generate-icons.mjs` regenera los PNG de la PWA desde `public/icons/icon.svg` (requiere Playwright)
