-- Profil: Lieblingsfarben (Wunsch des Users, 17.12.2026).
-- Im Supabase-Dashboard unter "SQL Editor" ausführen. Idempotent.
--
-- profiles.favorite_colors hält die gewählten Manafarben als Buchstaben in fester Reihenfolge
-- W, U, B, R, G (C = farblos), z. B. {U,R}. Angezeigt als Manasymbole im Profil-Kopf, gewählt
-- im Einstellungen-Popup des eigenen Profils. Keine neue Policy: Schreiben folgt dem bestehenden
-- Update-Recht auf die eigene Profilzeile, Lesen dem auf profiles.
--
-- Ohne dieses Skript fehlt in der App nur die Auswahl der Lieblingsfarben.
-- Setzt sql/lieblingscommander-artwork-2026-12-16.sql voraus (public_profile mit Artwork).

alter table public.profiles
  add column if not exists favorite_colors text[] not null default '{}';

-- public_profile() gibt die Farben mit heraus, damit auch Besucher ohne Login sie sehen.
-- Neue Rückgabespalte -> drop + create.
drop function if exists public.public_profile(uuid);

create function public.public_profile(p_user_id uuid)
returns table (
  display_name text,
  avatar_url text,
  favorite_commanders text[],
  favorite_commander_art jsonb,
  favorite_colors text[]
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.display_name::text,
    p.avatar_url::text,
    coalesce(p.favorite_commanders::text[], '{}'),
    coalesce(p.favorite_commander_art, '{}'::jsonb),
    coalesce(p.favorite_colors, '{}')
  from public.profiles p
  where p.id = p_user_id;
$$;

grant execute on function public.public_profile(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
