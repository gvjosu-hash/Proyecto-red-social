-- Datos de demostración (solo desarrollo local: `supabase db reset`).
-- Publicaciones alrededor del Obelisco, Buenos Aires (-34.6037, -58.3816).
-- Cambia el centro en la variable v_lat / v_lng si quieres probar en otra ciudad.

do $$
declare
  v_lat double precision := -34.6037;
  v_lng double precision := -58.3816;
  u1 uuid := 'a0000000-0000-0000-0000-000000000001';
  u2 uuid := 'a0000000-0000-0000-0000-000000000002';
  u3 uuid := 'a0000000-0000-0000-0000-000000000003';
  pt extensions.geography;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, raw_app_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values
    (u1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'lucia@pulso.test', crypt('pulso123', gen_salt('bf')), now(), '{"full_name":"Lucía Fernández"}', '{"provider":"email","providers":["email"]}', now(), now(), '', '', '', ''),
    (u2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mateo@pulso.test', crypt('pulso123', gen_salt('bf')), now(), '{"full_name":"Mateo Ruiz"}', '{"provider":"email","providers":["email"]}', now(), now(), '', '', '', ''),
    (u3, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carla@pulso.test', crypt('pulso123', gen_salt('bf')), now(), '{"full_name":"Carla Gómez"}', '{"provider":"email","providers":["email"]}', now(), now(), '', '', '', '')
  on conflict (id) do nothing;

  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  select gen_random_uuid(), u.id, u.id::text, jsonb_build_object('sub', u.id::text, 'email', u.email), 'email', now(), now(), now()
  from auth.users u where u.id in (u1, u2, u3)
  on conflict do nothing;

  update public.profiles set neighborhood = 'San Nicolás', city = 'Buenos Aires', bio = 'Coordino la huerta de la plaza 🌱' where id = u1;
  update public.profiles set neighborhood = 'Monserrat', city = 'Buenos Aires', bio = 'Ciclista urbano. Arreglo bicis gratis los domingos.' where id = u2;
  update public.profiles set neighborhood = 'Balvanera', city = 'Buenos Aires', bio = 'Rescatista de gatos.' where id = u3;

  insert into public.posts (author_id, type, title, body, location, address, node_id, is_live_capture, event_at, expires_at, created_at) values
    (u2, 'alerta', 'Corte de calle por obra en Av. Corrientes',
       'Hay una cuadrilla trabajando, sólo pasa un carril. Mejor desviar por Sarmiento.',
       extensions.st_setsrid(extensions.st_makepoint(v_lng + 0.002, v_lat + 0.001), 4326)::extensions.geography, 'Corrientes y Talcahuano',
       (select id from public.nodes where slug = 'movilidad'), true, null, now() + interval '20 hours', now() - interval '40 minutes'),
    (u3, 'ayuda', 'Se perdió gata tricolor, responde a "Mora"',
       'Salió anoche por el balcón. Tiene collar rosa. Si la ven, avisen por el círculo 🙏',
       extensions.st_setsrid(extensions.st_makepoint(v_lng - 0.004, v_lat + 0.003), 4326)::extensions.geography, 'Pasaje Rivarola',
       (select id from public.nodes where slug = 'mascotas'), false, null, now() + interval '6 days', now() - interval '3 hours'),
    (u1, 'convocatoria', 'Jornada de huerta en la plaza: traigan guantes',
       'Vamos a plantar aromáticas y armar la compostera. Hay mate.',
       extensions.st_setsrid(extensions.st_makepoint(v_lng + 0.006, v_lat - 0.004), 4326)::extensions.geography, 'Plaza Lavalle',
       (select id from public.nodes where slug = 'huerta'), false, now() + interval '2 days', now() + interval '2 days 6 hours', now() - interval '5 hours'),
    (u2, 'trueque', 'Cambio casco de bici (M) por luces traseras',
       'Casco casi nuevo, me quedó chico.',
       extensions.st_setsrid(extensions.st_makepoint(v_lng - 0.010, v_lat - 0.006), 4326)::extensions.geography, null,
       (select id from public.nodes where slug = 'deporte'), false, null, now() + interval '12 days', now() - interval '1 day'),
    (u3, 'recomendacion', 'La ferretería de Uruguay al 500 hace copias de llaves en 5 min',
       'Atienden súper bien y son baratos.',
       extensions.st_setsrid(extensions.st_makepoint(v_lng + 0.001, v_lat - 0.008), 4326)::extensions.geography, 'Uruguay 500',
       (select id from public.nodes where slug = 'comercio-local'), false, null, null, now() - interval '2 days'),
    (u1, 'alerta', 'Sin luz en toda la manzana desde las 19 h',
       'Ya hicimos el reclamo a la distribuidora. Número de reclamo en el círculo.',
       extensions.st_setsrid(extensions.st_makepoint(v_lng - 0.0015, v_lat - 0.0012), 4326)::extensions.geography, 'Lavalle y Libertad',
       (select id from public.nodes where slug = 'servicios'), true, null, now() + interval '22 hours', now() - interval '15 minutes'),
    (u2, 'convocatoria', 'Bicicleteada nocturna por el bajo',
       'Salimos desde el Obelisco. Ritmo tranqui, traer luces.',
       extensions.st_setsrid(extensions.st_makepoint(v_lng + 0.0002, v_lat + 0.0001), 4326)::extensions.geography, 'Obelisco',
       (select id from public.nodes where slug = 'deporte'), false, now() + interval '30 hours', now() + interval '36 hours', now() - interval '6 hours'),
    (u3, 'ayuda', 'Ofrezco: acompaño a hacer trámites a adultos mayores',
       'Los martes y jueves por la mañana tengo tiempo libre.',
       extensions.st_setsrid(extensions.st_makepoint(v_lng + 0.03, v_lat + 0.02), 4326)::extensions.geography, null,
       (select id from public.nodes where slug = 'ayuda-mutua'), false, null, now() + interval '7 days', now() - interval '8 hours');

  -- Algunas validaciones cruzadas (actualizan contadores y reputación vía trigger)
  insert into public.confirmations (post_id, user_id, kind)
  select p.id, u, k::public.confirmation_kind
  from public.posts p
  cross join (values (u1), (u2), (u3)) as us(u)
  cross join (values ('confirmo'), ('util')) as ks(k)
  where p.author_id <> u and (p.type in ('alerta', 'recomendacion') or k = 'util')
  on conflict do nothing;
end $$;
