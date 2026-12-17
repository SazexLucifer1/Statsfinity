-- Allgemeine Spiel-Statistik für die Ansicht "Global" im Statistik-Tab (Wunsch des Users,
-- 17.12.2026): Spieldauer, Siegzug, Siegarten, Zugreihenfolge und Winrate je Farbe bzw.
-- Farbkombination über ALLE Partien der Website. Wie die übrigen Global-Funktionen
-- (sql/global-overview-stats-2026-09-04.sql) SECURITY DEFINER, weil RLS sonst nur die eigenen
-- Gruppen zeigt - geliefert werden ausschließlich Summen, nie Namen, Daten einzelner Partien oder
-- Decks.
--
-- Die Regeln sind dieselben wie in match-insights.ts (durationStats(), overallSummary(),
-- winConditionStats(), turnOrderStats()) und color-win-rates/:
--   * Partien zählen ohne die Verlierer-Platzhalter des Excel-Imports; für die Winrate je Farbe
--     zählen deren Datensätze mit genau einem Spieler mit (countsForPlayers()).
--   * Dauer = played_at - started_at, nur 3 Minuten bis 8 Stunden.
--   * Siegarten nur aus Partien, die mit dem Tracker gespielt wurden (started_at gesetzt) - nur dort
--     konnte man eine Siegart wählen; ohne Auswahl zählt die Partie unter "Anderes".
--   * Wer gewonnen hat: Two-Headed Giant über das Team, Archenemy über '__OTHERS__', sonst Name.
--
-- Setzt voraus: sql/partie-verlauf-2026-10-04.sql, sql/partie-ergebnis-deck-version-2026-10-06.sql
-- und sql/siegarten-mehrfach-2026-12-14.sql.
--
-- Manuell im Supabase-SQL-Editor ausführen. Bis dahin zeigt die App diese Kästen nicht
-- (DeckService.getGlobalGameStats() liefert null).

create or replace function public.global_game_stats(
  p_modes text[] default null,
  p_formats text[] default null
)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  with base as (
    select m.id, m.game_mode, coalesce(m.winner_name, '') as winner_name, m.played_at,
           m.started_at, m.win_turn, m.win_condition, m.win_conditions,
           coalesce(m.winner_name, '') in ('Unbekannt (Import)', 'Archenemy (Import)') as import_loss
    from matches m
    where m.counts_in_general_stats is distinct from false
      and (p_modes is null or m.game_mode = any(p_modes))
      and (p_formats is null or m.game_format = any(p_formats) or m.game_format is null)
  ),
  games as (
    select * from base where not import_loss
  ),
  player_rows as (
    select b.id, b.import_loss, mp.turn_order, mp.deck_id,
      case
        when b.winner_name = '__DRAW__' then false
        when b.game_mode = 'Two-Headed Giant' then mp.team is not null and mp.team = b.winner_name
        when b.game_mode = 'Archenemy' and b.winner_name = '__OTHERS__'
          then not coalesce(mp.is_archenemy, false)
        else coalesce(mp.player_name, p.display_name) = b.winner_name
      end as won,
      count(*) over (partition by b.id) as players_in_match
    from base b
    join match_players mp on mp.match_id = b.id
    left join players p on p.id = mp.player_id
  ),
  durations as (
    select round(extract(epoch from (played_at - started_at)) / 60.0)::int as minutes, played_at
    from games
    where started_at is not null and played_at is not null
      and extract(epoch from (played_at - started_at)) between 3 * 60 and 8 * 60 * 60
  ),
  win_turns as (
    select win_turn, played_at from games
    where win_turn is not null and win_turn > 0 and winner_name <> '__DRAW__'
  ),
  conditions as (
    select distinct g.id, c as condition
    from games g
    cross join lateral unnest(
      case
        when cardinality(coalesce(g.win_conditions, '{}')) > 0 then g.win_conditions
        when g.win_condition is not null then array[g.win_condition]
        else array['other']
      end
    ) as c
    where g.started_at is not null and g.winner_name <> '__DRAW__'
  ),
  seats as (
    select turn_order as seat, count(*) as games, count(*) filter (where won) as wins
    from player_rows
    where not import_loss and turn_order is not null and turn_order > 0
    group by turn_order
  ),
  deck_rows as (
    select pr.won,
      array(
        select c from unnest(d.color_identity) c
        order by position(c in 'WUBRG')
      ) as colors
    from player_rows pr
    join decks d on d.id = pr.deck_id
    where not pr.import_loss or pr.players_in_match = 1
  ),
  axis as (
    select c as color, count(*) as games, count(*) filter (where won) as wins
    from deck_rows
    cross join lateral unnest(
      case when cardinality(colors) = 0 then array['C'] else colors end
    ) as c
    group by c
  ),
  combos as (
    select colors, count(*) as games, count(*) filter (where won) as wins
    from deck_rows
    group by colors
  )
  select jsonb_build_object(
    'duration', (
      select jsonb_build_object(
        'games', count(*),
        'avg', round(avg(minutes)),
        'min', min(minutes),
        'max', max(minutes),
        'since', min(played_at),
        'buckets', jsonb_build_array(
          count(*) filter (where minutes < 60),
          count(*) filter (where minutes >= 60 and minutes < 90),
          count(*) filter (where minutes >= 90 and minutes < 120),
          count(*) filter (where minutes >= 120 and minutes < 180),
          count(*) filter (where minutes >= 180)
        )
      )
      from durations
    ),
    'winTurn', (
      select jsonb_build_object(
        'games', count(*),
        'avg', round(avg(win_turn)::numeric, 1),
        'since', min(played_at),
        'byTurn', coalesce((
          select jsonb_agg(jsonb_build_object('turn', t, 'count', n) order by t)
          from (select least(win_turn, 12) as t, count(*) as n from win_turns group by 1) x
        ), '[]'::jsonb)
      )
      from win_turns
    ),
    'winConditions', coalesce((
      select jsonb_agg(jsonb_build_object('condition', condition, 'count', n))
      from (select condition, count(*) as n from conditions group by condition) x
    ), '[]'::jsonb),
    'winConditionGames', (select count(distinct id) from conditions),
    'seats', coalesce((
      select jsonb_agg(jsonb_build_object('seat', seat, 'games', games, 'wins', wins) order by seat)
      from seats
    ), '[]'::jsonb),
    'colors', coalesce((
      select jsonb_agg(jsonb_build_object('color', color, 'games', games, 'wins', wins))
      from axis
    ), '[]'::jsonb),
    'combos', coalesce((
      select jsonb_agg(jsonb_build_object('colors', to_jsonb(colors), 'games', games, 'wins', wins))
      from combos
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.global_game_stats(text[], text[]) from public;
grant execute on function public.global_game_stats(text[], text[]) to authenticated, anon;
