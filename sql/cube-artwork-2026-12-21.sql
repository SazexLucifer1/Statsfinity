-- Cube-Builder: Artwork-Einstellungen je Cube (Wunsch des Users, 21.12.2026). Im
-- Supabase-Dashboard unter "SQL Editor" ausführen; idempotent. Setzt sql/cubes-2026-10-17.sql
-- voraus. Keine neue Policy: Lesen und Schreiben folgen den Regeln von cube_lists. Fehlen die
-- Spalten, zeigt die App beide Einstellungen nicht.

-- banner_art = Name der Karte, deren Artwork der Kopf zeigt (Bild des im Cube gewählten Drucks);
-- NULL = das Artwork wechselt alle paar Sekunden zufällig zwischen den legendären Kreaturen des
-- Cubes. Fliegt die Karte aus dem Cube, gilt wieder der Wechsel.
alter table public.cube_lists add column if not exists banner_art text;

comment on column public.cube_lists.banner_art is
  'Kartenname fürs Artwork im Kopf des Cubes; NULL = wechselnd zufällig (legendäre Kreaturen).';

-- art_strict = beim Abgleich mit der Sammlung zählt bei Karten mit gewähltem Druck nur ein eigenes
-- Exemplar mit genau diesem Artwork (gleiche illustration_id, Sprache und Set egal) - für
-- Flavor-Cubes, in denen das Bild zählt. false = jede Fassung der Karte reicht (wie bisher).
-- Reine Client-Regel wie decks.collection_strict_art.
alter table public.cube_lists add column if not exists art_strict boolean not null default false;

comment on column public.cube_lists.art_strict is
  'Sammlung nur mit genau dem gewählten Artwork als vorhanden zählen (Karten mit gewähltem Druck).';
