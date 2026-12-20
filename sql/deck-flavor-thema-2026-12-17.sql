-- Flavor-Thema je Deck für die Bracket-1-Erkennung (Wunsch des Users, 17.12.2026).
--
-- Gespeichert wird das Scryfall-Glied selbst, z. B. 'art:foot' (Artwork-Tag) oder 'ft:book'
-- (Wort im Flavortext). Die App zählt damit, wie viele Nicht-Länder des Decks das Thema treffen;
-- ab 80 % gilt das Deck als Bracket 1.
--
-- Keine neue Policy: Lesen folgt der Sichtbarkeit des Decks, Schreiben dem Update-Recht
-- (wie Primer und Steckbrief).

alter table public.decks
  add column if not exists flavor_theme text;

alter table public.decks
  drop constraint if exists decks_flavor_theme_check;

alter table public.decks
  add constraint decks_flavor_theme_check
  check (flavor_theme is null or (flavor_theme ~ '^(art|ft):.+$' and length(flavor_theme) <= 80));
