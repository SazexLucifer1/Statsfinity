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
