-- Draft-/Cube-Partien von Decks lösen, die es zur Zeit der Partie noch gar nicht gab
-- (21.12.2026)
--
-- Anlass: Nach einem Commander-Draft hat ein Spieler ein Deck um seinen gedrafteten Commander
-- gebaut, danach hingen die Draft-Partien an diesem Deck. Das manuelle Verknüpfen
-- („Commander ohne Deck“ → Deck, DeckService.linkCommanderToDeck) nahm alle Partien mit dem
-- Commander-Namen mit, auch Cube und Draft. Im Code ist das behoben; dieses Skript räumt die
-- schon gesetzten Verknüpfungen auf.
--
-- Gelöst wird nur, was sicher falsch ist: Partie im Modus Cube oder Draft UND das Deck wurde
-- erst NACH der Partie angelegt - beim Spielen kann es also niemand ausgewählt haben.
-- Erst ab 01.09.2026: sql/deck-created-precon-year-2026-08-31.sql hat created_at älterer Decks
-- auf updated_at gesetzt, davor ist das Anlegedatum nicht verlässlich.
--
-- Die Partien bleiben erhalten und stehen danach wieder unter „Commander ohne Deck“ (Cube/Draft).
--
-- Ablauf im Supabase-SQL-Editor: erst Teil 1 ausführen und die Liste ansehen, dann Teil 2.

-- Teil 1: Vorschau - welche Partien betroffen wären
select
  m.played_at,
  m.game_mode,
  mp.player_name,
  mp.commander_name,
  d.name as deck_name,
  d.created_at as deck_angelegt
from public.match_players mp
join public.matches m on m.id = mp.match_id
join public.decks d on d.id = mp.deck_id
where m.game_mode in ('Cube', 'Draft')
  and m.played_at >= '2026-09-01'
  and d.created_at > m.played_at
order by m.played_at desc;

-- Teil 2: lösen
update public.match_players mp
set deck_id = null
from public.matches m, public.decks d
where m.id = mp.match_id
  and d.id = mp.deck_id
  and m.game_mode in ('Cube', 'Draft')
  and m.played_at >= '2026-09-01'
  and d.created_at > m.played_at;
