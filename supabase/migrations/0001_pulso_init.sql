-- =====================================================================
-- Pulso · Esquema inicial
-- Ejecutar en Supabase (SQL Editor o `supabase db push`).
-- =====================================================================

create extension if not exists postgis with schema extensions;

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
do $$ begin
  create type public.post_type as enum ('alerta', 'ayuda', 'recomendacion', 'trueque', 'convocatoria');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.post_status as enum ('activa', 'resuelta');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.confirmation_kind as enum ('confirmo', 'util');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------
-- Perfiles
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  avatar_url text,
  bio text check (char_length(bio) <= 160),
  neighborhood text,
  city text,
  reputation integer not null default 0,
  radius_km integer not null default 3 check (radius_km in (1, 3, 5, 10, 15)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Ubicación exacta del usuario: privada (solo el dueño la ve).
create table if not exists public.user_locations (
  user_id uuid primary key references auth.users (id) on delete cascade,
  location extensions.geography(point, 4326) not null,
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- Nodos de interés
-- ---------------------------------------------------------------------
create table if not exists public.nodes (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  description text,
  icon text not null default '📍',
  color text not null default '#ff3b2a',
  created_at timestamptz not null default now()
);

create table if not exists public.node_members (
  node_id uuid references public.nodes (id) on delete cascade,
  user_id uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (node_id, user_id)
);

insert into public.nodes (slug, name, description, icon, color) values
  ('seguridad',      'Seguridad',       'Alertas y prevención en el barrio',          '🛡️', '#ef4444'),
  ('mascotas',       'Mascotas',        'Perdidas, encontradas, adopciones',          '🐾', '#f59e0b'),
  ('huerta',         'Huerta urbana',   'Semillas, compost y cultivos',               '🌱', '#22c55e'),
  ('deporte',        'Deporte',         'Partidos, salidas a correr, bici',           '⚽', '#3b82f6'),
  ('comercio-local', 'Comercio local',  'Ofertas y recomendaciones de vecinos',       '🛍️', '#a855f7'),
  ('cultura',        'Cultura',         'Talleres, música, ferias',                   '🎭', '#ec4899'),
  ('movilidad',      'Movilidad',       'Tránsito, cortes, transporte público',       '🚲', '#06b6d4'),
  ('ambiente',       'Medio ambiente',  'Limpiezas, reciclaje, arbolado',             '🌍', '#10b981'),
  ('servicios',      'Servicios',       'Cortes de luz, agua, gas, internet',         '💡', '#eab308'),
  ('ayuda-mutua',    'Ayuda mutua',     'Favores, cuidados y apoyo entre vecinos',    '🤝', '#f97316')
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------
-- Publicaciones
-- ---------------------------------------------------------------------
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles (id) on delete cascade,
  type public.post_type not null,
  title text not null check (char_length(title) between 3 and 120),
  body text check (char_length(body) <= 2000),
  media_url text,
  media_type text check (media_type in ('image', 'video')),
  is_live_capture boolean not null default false,
  location extensions.geography(point, 4326) not null,
  address text,
  node_id uuid references public.nodes (id) on delete set null,
  event_at timestamptz,
  expires_at timestamptz,
  status public.post_status not null default 'activa',
  confirm_count integer not null default 0,
  useful_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists posts_location_idx on public.posts using gist (location);
create index if not exists posts_created_idx on public.posts (created_at desc);
create index if not exists posts_author_idx on public.posts (author_id);

-- Confirmaciones ("Confirmo" valida un hecho; "Útil" agradece el aporte)
create table if not exists public.confirmations (
  post_id uuid references public.posts (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete cascade,
  kind public.confirmation_kind not null,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id, kind)
);
create index if not exists confirmations_user_idx on public.confirmations (user_id);

create or replace function public.prevent_self_confirmation()
returns trigger language plpgsql as $$
begin
  if exists (select 1 from public.posts p where p.id = new.post_id and p.author_id = new.user_id) then
    raise exception 'No puedes confirmar tu propia publicación';
  end if;
  return new;
end; $$;

drop trigger if exists confirmations_no_self on public.confirmations;
create trigger confirmations_no_self
  before insert on public.confirmations
  for each row execute function public.prevent_self_confirmation();

-- Mantiene contadores y reputación (Confirmo = +1, Útil = +2 para el autor)
create or replace function public.apply_confirmation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_post_id uuid := coalesce(new.post_id, old.post_id);
  v_kind public.confirmation_kind := coalesce(new.kind, old.kind);
  v_delta integer := case when tg_op = 'INSERT' then 1 else -1 end;
  v_points integer := case when v_kind = 'util' then 2 else 1 end;
  v_author uuid;
begin
  if v_kind = 'confirmo' then
    update posts set confirm_count = greatest(0, confirm_count + v_delta) where id = v_post_id returning author_id into v_author;
  else
    update posts set useful_count = greatest(0, useful_count + v_delta) where id = v_post_id returning author_id into v_author;
  end if;

  if v_author is not null then
    update profiles set reputation = greatest(0, reputation + v_delta * v_points) where id = v_author;
  end if;
  return null;
end;
$$;

drop trigger if exists confirmations_apply on public.confirmations;
create trigger confirmations_apply
  after insert or delete on public.confirmations
  for each row execute function public.apply_confirmation();

-- ---------------------------------------------------------------------
-- Círculos efímeros (chat privado ligado a una publicación)
-- ---------------------------------------------------------------------
create table if not exists public.circles (
  id uuid primary key default gen_random_uuid(),
  post_id uuid unique not null references public.posts (id) on delete cascade,
  created_by uuid not null references public.profiles (id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists public.circle_members (
  circle_id uuid references public.circles (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (circle_id, user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists messages_circle_idx on public.messages (circle_id, created_at);

create or replace function public.is_circle_member(p_circle uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from circle_members where circle_id = p_circle and user_id = auth.uid());
$$;

-- ---------------------------------------------------------------------
-- Vista enriquecida de publicaciones
-- ---------------------------------------------------------------------
create or replace view public.posts_view
with (security_invoker = true) as
select
  p.id, p.author_id, p.type, p.title, p.body, p.media_url, p.media_type, p.is_live_capture,
  extensions.st_y(p.location::extensions.geometry) as lat,
  extensions.st_x(p.location::extensions.geometry) as lng,
  p.address, p.node_id, n.name as node_name, n.icon as node_icon, n.slug as node_slug,
  p.event_at, p.expires_at, p.status, p.confirm_count, p.useful_count, p.created_at,
  pr.full_name as author_name, pr.avatar_url as author_avatar, pr.reputation as author_reputation,
  pr.neighborhood as author_neighborhood,
  exists (select 1 from public.confirmations c where c.post_id = p.id and c.user_id = auth.uid() and c.kind = 'confirmo') as my_confirmed,
  exists (select 1 from public.confirmations c where c.post_id = p.id and c.user_id = auth.uid() and c.kind = 'util') as my_useful,
  (select c.id from public.circles c where c.post_id = p.id) as circle_id
from public.posts p
join public.profiles pr on pr.id = p.author_id
left join public.nodes n on n.id = p.node_id;

-- ---------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------

-- Guarda la ubicación actual del usuario
create or replace function public.update_my_location(p_lat double precision, p_lng double precision)
returns void
language sql
security invoker
set search_path = public, extensions
as $$
  insert into public.user_locations (user_id, location, updated_at)
  values (auth.uid(), st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography, now())
  on conflict (user_id) do update set location = excluded.location, updated_at = now();
$$;

-- Feed por proximidad + intención.
-- p_sort: 'relevancia' (por defecto), 'cercania', 'recientes'
create or replace function public.nearby_posts(
  p_lat double precision,
  p_lng double precision,
  p_radius_km integer default 3,
  p_types public.post_type[] default null,
  p_node_ids uuid[] default null,
  p_sort text default 'relevancia',
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid, author_id uuid, type public.post_type, title text, body text, media_url text, media_type text,
  is_live_capture boolean, lat double precision, lng double precision, address text, node_id uuid,
  node_name text, node_icon text, node_slug text, event_at timestamptz, expires_at timestamptz,
  status public.post_status, confirm_count integer, useful_count integer, created_at timestamptz,
  author_name text, author_avatar text, author_reputation integer, author_neighborhood text,
  my_confirmed boolean, my_useful boolean, circle_id uuid, distance_m double precision, score double precision
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  with origin as (
    select st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography as g
  ),
  base as (
    select v.*, st_distance(p.location, o.g) as distance_m
    from public.posts p
    cross join origin o
    join public.posts_view v on v.id = p.id
    where st_dwithin(p.location, o.g, p_radius_km * 1000)
      and (p.expires_at is null or p.expires_at > now())
      and (p_types is null or p.type = any (p_types))
      and (p_node_ids is null or p.node_id = any (p_node_ids))
  ),
  scored as (
    select b.*,
      ( (1 - least(b.distance_m / (p_radius_km * 1000.0), 1)) * 40                 -- proximidad
      + greatest(0, 30 - extract(epoch from now() - b.created_at) / 3600.0)         -- frescura (30h)
      + least(b.confirm_count + b.useful_count * 1.5, 30)                           -- validación comunitaria
      + case when b.is_live_capture then 12 else 0 end                              -- captura en vivo
      + case when b.type = 'alerta' and b.created_at > now() - interval '6 hours' then 20 else 0 end
      + case when b.type = 'convocatoria' and b.event_at between now() and now() + interval '48 hours' then 15 else 0 end
      - case when b.status = 'resuelta' then 25 else 0 end
      ) as score
    from base b
  )
  select s.id, s.author_id, s.type, s.title, s.body, s.media_url, s.media_type, s.is_live_capture, s.lat, s.lng,
         s.address, s.node_id, s.node_name, s.node_icon, s.node_slug, s.event_at, s.expires_at, s.status,
         s.confirm_count, s.useful_count, s.created_at, s.author_name, s.author_avatar, s.author_reputation,
         s.author_neighborhood, s.my_confirmed, s.my_useful, s.circle_id, s.distance_m, s.score
  from scored s
  order by
    case when p_sort = 'cercania' then s.distance_m end asc,
    case when p_sort = 'recientes' then extract(epoch from s.created_at) end desc,
    s.score desc
  limit least(p_limit, 100) offset p_offset;
$$;

-- Crear publicación con coordenadas (evita que el cliente arme geografías)
create or replace function public.create_post(
  p_type public.post_type,
  p_title text,
  p_body text,
  p_lat double precision,
  p_lng double precision,
  p_address text default null,
  p_media_url text default null,
  p_media_type text default null,
  p_is_live_capture boolean default false,
  p_node_id uuid default null,
  p_event_at timestamptz default null,
  p_expires_at timestamptz default null
)
returns uuid
language plpgsql
security invoker
set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_expires timestamptz := p_expires_at;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;

  -- Caducidad por defecto según la intención
  if v_expires is null then
    v_expires := case p_type
      when 'alerta' then now() + interval '24 hours'
      when 'convocatoria' then coalesce(p_event_at + interval '6 hours', now() + interval '7 days')
      when 'ayuda' then now() + interval '7 days'
      when 'trueque' then now() + interval '14 days'
      else null
    end;
  end if;

  insert into public.posts (author_id, type, title, body, location, address, media_url, media_type,
                            is_live_capture, node_id, event_at, expires_at)
  values (auth.uid(), p_type, p_title, p_body, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography,
          p_address, p_media_url, p_media_type, p_is_live_capture, p_node_id, p_event_at, v_expires)
  returning id into v_id;

  return v_id;
end;
$$;

-- Unirse (o crear) el círculo efímero de una publicación
create or replace function public.join_circle(p_post_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_circle uuid;
  v_post record;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;

  select * into v_post from posts where id = p_post_id;
  if not found then raise exception 'Publicación inexistente'; end if;

  select id into v_circle from circles where post_id = p_post_id;

  if v_circle is null then
    insert into circles (post_id, created_by, expires_at)
    values (
      p_post_id,
      auth.uid(),
      greatest(
        now() + interval '24 hours',
        coalesce(v_post.event_at + interval '24 hours', v_post.expires_at, now() + interval '48 hours')
      )
    )
    on conflict (post_id) do nothing
    returning id into v_circle;

    if v_circle is null then
      select id into v_circle from circles where post_id = p_post_id;
    end if;

    -- El autor de la publicación siempre forma parte del círculo
    insert into circle_members (circle_id, user_id) values (v_circle, v_post.author_id)
    on conflict do nothing;
  end if;

  if exists (select 1 from circles where id = v_circle and expires_at < now()) then
    raise exception 'Este círculo ya expiró';
  end if;

  insert into circle_members (circle_id, user_id) values (v_circle, auth.uid())
  on conflict do nothing;

  return v_circle;
end;
$$;

-- Limpieza de círculos expirados (programable con pg_cron)
create or replace function public.purge_expired_circles()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_count integer;
begin
  delete from circles where expires_at < now() - interval '1 hour';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.purge_expired_circles() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.user_locations enable row level security;
alter table public.nodes enable row level security;
alter table public.node_members enable row level security;
alter table public.posts enable row level security;
alter table public.confirmations enable row level security;
alter table public.circles enable row level security;
alter table public.circle_members enable row level security;
alter table public.messages enable row level security;

-- profiles
drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles for select to authenticated using (true);
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- La reputación solo la modifica el sistema (funciones security definer)
create or replace function public.protect_profile_system_fields()
returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.reputation := old.reputation;
    new.id := old.id;
  end if;
  new.updated_at := now();
  return new;
end; $$;
drop trigger if exists profiles_protect on public.profiles;
create trigger profiles_protect before update on public.profiles
  for each row execute function public.protect_profile_system_fields();

-- user_locations: solo el dueño
drop policy if exists "locations_own" on public.user_locations;
create policy "locations_own" on public.user_locations for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- nodes
drop policy if exists "nodes_select" on public.nodes;
create policy "nodes_select" on public.nodes for select to authenticated using (true);

-- node_members
drop policy if exists "node_members_select" on public.node_members;
create policy "node_members_select" on public.node_members for select to authenticated using (true);
drop policy if exists "node_members_insert" on public.node_members;
create policy "node_members_insert" on public.node_members for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "node_members_delete" on public.node_members;
create policy "node_members_delete" on public.node_members for delete to authenticated using (user_id = auth.uid());

-- posts
drop policy if exists "posts_select" on public.posts;
create policy "posts_select" on public.posts for select to authenticated using (true);
drop policy if exists "posts_insert" on public.posts;
create policy "posts_insert" on public.posts for insert to authenticated with check (author_id = auth.uid());
drop policy if exists "posts_update_own" on public.posts;
create policy "posts_update_own" on public.posts for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());
drop policy if exists "posts_delete_own" on public.posts;
create policy "posts_delete_own" on public.posts for delete to authenticated using (author_id = auth.uid());

-- Los contadores solo los modifica el sistema
create or replace function public.protect_post_system_fields()
returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.confirm_count := 0;
      new.useful_count := 0;
    else
      new.confirm_count := old.confirm_count;
      new.useful_count := old.useful_count;
      new.author_id := old.author_id;
      new.created_at := old.created_at;
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists posts_protect on public.posts;
create trigger posts_protect before insert or update on public.posts
  for each row execute function public.protect_post_system_fields();

-- confirmations
drop policy if exists "confirmations_select" on public.confirmations;
create policy "confirmations_select" on public.confirmations for select to authenticated using (true);
drop policy if exists "confirmations_insert" on public.confirmations;
create policy "confirmations_insert" on public.confirmations for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "confirmations_delete" on public.confirmations;
create policy "confirmations_delete" on public.confirmations for delete to authenticated using (user_id = auth.uid());

-- circles: visibles para usuarios autenticados (para poder unirse); creación vía RPC
drop policy if exists "circles_select" on public.circles;
create policy "circles_select" on public.circles for select to authenticated using (true);

-- circle_members
drop policy if exists "circle_members_select" on public.circle_members;
create policy "circle_members_select" on public.circle_members for select to authenticated
  using (public.is_circle_member(circle_id));
drop policy if exists "circle_members_leave" on public.circle_members;
create policy "circle_members_leave" on public.circle_members for delete to authenticated using (user_id = auth.uid());

-- messages: solo miembros; escribir solo si el círculo no expiró
drop policy if exists "messages_select" on public.messages;
create policy "messages_select" on public.messages for select to authenticated
  using (public.is_circle_member(circle_id));
drop policy if exists "messages_insert" on public.messages;
create policy "messages_insert" on public.messages for insert to authenticated
  with check (
    user_id = auth.uid()
    and public.is_circle_member(circle_id)
    and exists (select 1 from public.circles c where c.id = circle_id and c.expires_at > now())
  );

-- ---------------------------------------------------------------------
-- Storage: bucket público "media" (cada usuario escribe en su carpeta)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 26214400, array['image/jpeg', 'image/png', 'image/webp', 'video/webm', 'video/mp4'])
on conflict (id) do nothing;

drop policy if exists "media_read" on storage.objects;
create policy "media_read" on storage.objects for select using (bucket_id = 'media');
drop policy if exists "media_insert_own" on storage.objects;
create policy "media_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "media_delete_own" on storage.objects;
create policy "media_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------
do $$ begin
  alter publication supabase_realtime add table public.posts;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null; when undefined_object then null; end $$;
