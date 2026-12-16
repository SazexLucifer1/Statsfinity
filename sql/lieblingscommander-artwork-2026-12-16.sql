-- Lieblingscommander: eigenes Artwork je Commander (Wunsch des Users, 16.12.2026).
-- Im Supabase-Dashboard unter "SQL Editor" ausführen. Idempotent.
--
-- profiles.favorite_commanders bleibt die Namensliste (Reihenfolge, höchstens 3). Daneben hält
-- favorite_commander_art je Kartenname den gewählten Druck:
--   { "Omo, Queen of Vesuva": { "imageUrl": "https://cards.scryfall.io/…", "backImageUrl": null } }
-- Fehlt ein Name, zeigt die App das Standardbild. Keine neue Policy: Schreiben folgt dem
-- bestehenden Update-Recht auf die eigene Profilzeile, Lesen dem auf profiles.
--
-- Ohne dieses Skript fehlt in der App nur der Knopf "Artwork" im Bearbeiten-Dialog.

alter table public.profiles
  add column if not exists favorite_commander_art jsonb not null default '{}'::jsonb;

-- public_profile() (sql/oeffentliches-profil-2026-09-23.sql) gibt das Artwork mit heraus, damit
-- auch Besucher ohne Login das gewählte Bild sehen. Neue Rückgabespalte -> drop + create.
drop function if exists public.public_profile(uuid);

create function public.public_profile(p_user_id uuid)
returns table (
  display_name text,
  avatar_url text,
  favorite_commanders text[],
  favorite_commander_art jsonb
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
    coalesce(p.favorite_commander_art, '{}'::jsonb)
  from public.profiles p
  where p.id = p_user_id;
$$;

grant execute on function public.public_profile(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
