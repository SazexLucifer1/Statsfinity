-- Cube-Builder: festes Artwork im Kopf des Cubes (Wunsch des Users, 21.12.2026). Im
-- Supabase-Dashboard unter "SQL Editor" ausführen; idempotent. Setzt sql/cubes-2026-10-17.sql
-- voraus.
--
-- banner_art = Name der Karte, deren Artwork der Kopf zeigt (Bild des im Cube gewählten Drucks);
-- NULL = das Artwork wechselt alle paar Sekunden zufällig zwischen den legendären Kreaturen des
-- Cubes. Fliegt die Karte aus dem Cube, gilt wieder der Wechsel. Keine neue Policy: Lesen und
-- Schreiben folgen den Regeln von cube_lists. Fehlt die Spalte, zeigt die App die Auswahl nicht.
alter table public.cube_lists add column if not exists banner_art text;

comment on column public.cube_lists.banner_art is
  'Kartenname fürs Artwork im Kopf des Cubes; NULL = wechselnd zufällig (legendäre Kreaturen).';
