-- Jahresabschluss-Draft 2026: Turnier und Partien wieder als Draft führen (21.12.2026)
--
-- Das Turnier wurde vom Jahresquiz als 'Draft' angelegt, stand in der Datenbank aber auf
-- 'Normal' - und damit auch alle 9 Partien vom 13.12.2026. Folge: Als Stefan am 16.12. ein Deck
-- um seinen gedrafteten Commander (Rakdos, Patron of Chaos) gebaut hat, hat die App die
-- Draft-Partien ganz regulär als „normale“ Partien ohne Deck an das neue Deck gehängt
-- (DeckService.backfillDeckLinks, das Cube/Draft eigentlich auslässt).
--
-- Ablauf im Supabase-SQL-Editor: erst Teil 1 ansehen, dann Teil 2 bis 4 ausführen, dann Teil 5.

-- Teil 1: Vorschau - alle Partien vom 13.12.2026, mit Turnier und verknüpftem Deck
select
  m.played_at,
  m.game_mode,
  m.game_format,
  t.name as turnier,
  mp.player_name,
  mp.commander_name,
  d.name as deck_name,
  d.created_at as deck_angelegt
from public.matches m
join public.match_players mp on mp.match_id = m.id
left join public.tournament_matches tm on tm.id = m.tournament_match_id
left join public.tournaments t on t.id = tm.tournament_id
left join public.decks d on d.id = mp.deck_id
where (m.played_at at time zone 'Europe/Berlin')::date = date '2026-12-13'
order by m.played_at, mp.player_name;

-- Teil 2: das Turnier wieder auf Draft (Mystery Booster Commander, Format Commander)
update public.tournaments t
set game_mode = 'Draft',
    game_format = 'Commander',
    draft_set = coalesce(t.draft_set, jsonb_build_object(
      'id', 'a4135564-9f37-4aaf-963a-90666f843e0d',
      'code', 'mbc',
      'name', 'Mystery Booster Commander Edition',
      'releasedAt', '2026-10-19',
      'set_type', 'draft_innovation'
    ))
where t.name in ('Jahresabschluss-Draft 2026', 'Year-end draft 2026');

-- Teil 3: alle Partien dieses Turniers ebenso
update public.matches m
set game_mode = 'Draft',
    game_format = 'Commander',
    draft_set_id = coalesce(m.draft_set_id, 'a4135564-9f37-4aaf-963a-90666f843e0d'),
    draft_set_code = coalesce(m.draft_set_code, 'mbc'),
    draft_set_name = coalesce(m.draft_set_name, 'Mystery Booster Commander Edition'),
    draft_set_released_at = coalesce(m.draft_set_released_at, '2026-10-19')
where m.tournament_match_id in (
  select tm.id
  from public.tournament_matches tm
  join public.tournaments t on t.id = tm.tournament_id
  where t.name in ('Jahresabschluss-Draft 2026', 'Year-end draft 2026')
);

-- Teil 4: Decks lösen, die es zur Zeit der Partie noch nicht gab (gedraftete Commander, um die
-- später ein Deck gebaut wurde). Absichtlich gewählte, schon vorher vorhandene Decks bleiben.
update public.match_players mp
set deck_id = null
from public.matches m, public.decks d
where m.id = mp.match_id
  and d.id = mp.deck_id
  and d.created_at > m.played_at
  and m.tournament_match_id in (
    select tm.id
    from public.tournament_matches tm
    join public.tournaments t on t.id = tm.tournament_id
    where t.name in ('Jahresabschluss-Draft 2026', 'Year-end draft 2026')
  );

-- Teil 5: Kontrolle - sollte nur noch 'Draft' zeigen, 9 Partien, keine späteren Decks
select m.game_mode, m.game_format, m.draft_set_code, count(distinct m.id) as partien,
       count(d.id) filter (where d.created_at > m.played_at) as spaeter_gebaute_decks
from public.matches m
join public.tournament_matches tm on tm.id = m.tournament_match_id
join public.tournaments t on t.id = tm.tournament_id
left join public.match_players mp on mp.match_id = m.id
left join public.decks d on d.id = mp.deck_id
where t.name in ('Jahresabschluss-Draft 2026', 'Year-end draft 2026')
group by 1, 2, 3;
