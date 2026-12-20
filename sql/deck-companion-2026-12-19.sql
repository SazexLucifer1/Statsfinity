-- Companion je Deck (Wunsch des Users, 19.12.2026): eine Karte lässt sich als Companion markieren.
-- Sie steht dann in einem eigenen Abschnitt "Companion" der Kartenliste - nicht im Maybeboard und
-- ohne zur Deckgröße zu zählen.
--
-- Eine Spalte an deck_cards. Eine Companion-Zeile hat zusätzlich is_maybeboard = true: Damit
-- bleibt sie in jeder bestehenden Auswertung (Kartenzahl, Analyse, Bracket, Bauregeln, Sammlung,
-- SQL-Funktionen) automatisch draußen, ohne dass eine davon etwas von Companions wissen muss.
-- Die App trennt bei der Anzeige nur Maybeboard und Companion. Keine neue Policy - es gelten die
-- Regeln von deck_cards.
--
-- Im Supabase-Dashboard unter "SQL Editor" ausführen. Gefahrlos mehrfach ausführbar.

alter table public.deck_cards
  add column if not exists is_companion boolean not null default false;

comment on column public.deck_cards.is_companion is
  'Karte ist der Companion des Decks. Immer zusammen mit is_maybeboard = true, damit sie in keiner Auswertung zur Deckgröße zählt.';

-- Bannliste: Der Companion zählt mit (z. B. Lutri ist in Commander gebannt), obwohl er im
-- Maybeboard steht. Sonst unverändert wie in sql/format-bannliste-2026-09-23.sql - die Regel
-- steht ein zweites Mal in BanlistService.violationsIn().
create or replace function public.deck_banned_cards(p_deck_ids uuid[])
returns table (
  deck_id uuid,
  card_name text,
  status text
)
language sql
stable
set search_path = public
as $$
  select c.deck_id, min(c.card_name), b.status
  from public.deck_cards c
  join public.decks d on d.id = c.deck_id
  join public.format_banlist b
    on b.format = d.format
   and b.name_normalized = lower(translate(btrim(split_part(c.card_name, ' // ', 1)), '’‘´`', ''''''''''))
  where c.deck_id = any(p_deck_ids)
    and (not coalesce(c.is_maybeboard, false) or c.is_companion)
    and not coalesce(c.is_token, false)
  group by c.deck_id, b.name_normalized, b.status
  having b.status = 'banned' or sum(c.quantity) > 1;
$$;
grant execute on function public.deck_banned_cards(uuid[]) to anon, authenticated;

notify pgrst, 'reload schema';
