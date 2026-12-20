-- Artwork-Tags je Karte für den Flavor-Vorschlag (Bracket 1, Wunsch des Users, 19.12.2026).
--
-- Gefüllt vom nächtlichen Scryfall-Abgleich, Teil 6 (scripts/sync-scryfall-bulk.js) aus Scryfalls
-- Bulk-Dateien "art_tags" (Tagger) und "unique_artwork". Je Karte (Schlüssel wie
-- scryfall_cards.front_name_normalized) die Slugs aller Artwork-Tags irgendeines ihrer Bilder,
-- einschließlich der Ober-Tags (Scryfalls Suche art:cat findet auch Löwen). Bereits gefiltert:
-- keine Ebenen, Marken, echten Orte, Kunststile, Signaturen und Figuren-Namen, nur Tags mit
-- 20 bis 2000 Karten. Rund 35.000 Zeilen, gemessen ~5-6 MB.
--
-- Ein Text-Array je Karte statt einer Zeile je Karte und Tag: ~370.000 Paare kosteten als Zeilen
-- samt Primärschlüssel ein Vielfaches (dieselbe Falle wie früher bei spellbook_combo_cards).

create table if not exists public.scryfall_card_art_tags (
  name_normalized text primary key,
  tags text[] not null,
  synced_at timestamptz not null default now()
);

comment on table public.scryfall_card_art_tags is
  'Artwork-Tags (Scryfall Tagger) je Karte, inklusive Ober-Tags, gefiltert. Schlüssel wie scryfall_cards.front_name_normalized. Gefüllt vom nächtlichen Scryfall-Abgleich, Teil 6.';

-- Für das Aufräumen am Ende des Nachtlaufs.
create index if not exists scryfall_card_art_tags_synced_at
  on public.scryfall_card_art_tags (synced_at);

alter table public.scryfall_card_art_tags enable row level security;

drop policy if exists "Card art tags are readable by anyone" on public.scryfall_card_art_tags;
create policy "Card art tags are readable by anyone"
on public.scryfall_card_art_tags
for select
to public
using (true);

grant select on public.scryfall_card_art_tags to anon, authenticated;
