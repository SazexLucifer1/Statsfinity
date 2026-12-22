-- Statistik ohne alte Excel-Importe (Wunsch des Users, 22.12.2026): Alles vor dem Start des
-- Live-Trackings (17.07.2026) und jeder Import-Datensatz zählt nirgends mehr. In der App erledigt
-- das countsAsLive() (match-utils.ts); hier dieselbe Regel für die Zahlen, die der Server rechnet:
-- weltweite Statistik, Deck-Zahlen fremder Decks und die Bilanz "Du gegen ...". Deck-Zahlen zählen
-- außerdem Freundesspiele mit (Partien ohne Gruppe, dort steht nur player_name).
--
-- Es wird NICHTS gelöscht, die alten Partien bleiben in der Datenbank. Im Supabase-SQL-Editor
-- ausführen; kann gefahrlos mehrfach laufen. Bis dahin zeigen nur diese Zahlen noch die Importe.
--
-- Zurück zum alten Stand: sql/global-stats-format-filter-2026-09-03.sql (ohne die drop-Zeilen),
-- sql/global-overview-stats-2026-09-04.sql, sql/global-spiel-statistik-2026-12-17.sql,
-- Teil 3 von sql/statistik-server-2026-12-15.sql und head_to_head() aus sql/freunde-2026-10-04.sql.

-- Import-Datensätze tragen teils den 31.12. ihres Jahres, das Datum allein reicht nicht: Sie haben
-- immer genau einen Spieler, eine echte Partie immer mindestens zwei.
create or replace function public.ist_live_partie(
  p_id uuid,
  p_played_at timestamptz,
  p_winner text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_played_at >= timestamptz '2026-07-17 00:00:00+00'
    and coalesce(p_winner, '') not in ('Unbekannt (Import)', 'Archenemy (Import)')
    and (select count(*) from public.match_players x where x.match_id = p_id) <> 1;
$$;

-- Nur für die Funktionen unten, nicht als eigener Aufruf der App.
revoke all on function public.ist_live_partie(uuid, timestamptz, text) from public, anon, authenticated;

create or replace function public.global_deck_commander_stats(
  p_modes text[] default null,
  p_formats text[] default null
)
returns table (
  bucket text,               -- 'deck' | 'commander'
  deck_id uuid,
  name text,                 -- Deck- oder Commander-Name
  commander_image_url text,
  games bigint,
  wins bigint
)
language sql
security definer
set search_path = public
stable
as $$
  with deck_bucket as (
    select
      d.id as deck_id,
      d.name as deck_name,
      (
        select dc.image_url from deck_cards dc
        where dc.deck_id = d.id and dc.is_commander and dc.image_url is not null
        limit 1
      ) as commander_image_url,
      count(*) filter (where m.counts_in_general_stats is distinct from false) as games,
      count(*) filter (
        where m.counts_in_general_stats is distinct from false and (
          case
            when m.game_mode = 'Two-Headed Giant' then mp.team is not null and mp.team = m.winner_name
            when m.game_mode = 'Archenemy' then
              case
                when m.winner_name = '__OTHERS__' then not coalesce(mp.is_archenemy, false)
                else coalesce(mp.player_name, p.display_name) = m.winner_name
              end
            else coalesce(mp.player_name, p.display_name) = m.winner_name
          end
        )
      ) as wins
    from decks d
    join match_players mp on mp.deck_id = d.id
    join matches m on m.id = mp.match_id
    left join players p on p.id = mp.player_id
    where not d.is_private and not d.is_precon
      and public.ist_live_partie(m.id, m.played_at, m.winner_name)
      and (p_modes is null or m.game_mode = any(p_modes))
      and (p_formats is null or m.game_format = any(p_formats) or m.game_format is null)
    group by d.id, d.name
  ),
  commander_bucket as (
    select
      mp.commander_name,
      count(*) filter (where m.counts_in_general_stats is distinct from false) as games,
      count(*) filter (
        where m.counts_in_general_stats is distinct from false and (
          case
            when m.game_mode = 'Two-Headed Giant' then mp.team is not null and mp.team = m.winner_name
            when m.game_mode = 'Archenemy' then
              case
                when m.winner_name = '__OTHERS__' then not coalesce(mp.is_archenemy, false)
                else coalesce(mp.player_name, p.display_name) = m.winner_name
              end
            else coalesce(mp.player_name, p.display_name) = m.winner_name
          end
        )
      ) as wins
    from match_players mp
    join matches m on m.id = mp.match_id
    left join players p on p.id = mp.player_id
    left join decks d on d.id = mp.deck_id
    where mp.commander_name is not null
      and public.ist_live_partie(m.id, m.played_at, m.winner_name)
      and (mp.deck_id is null or (d.is_precon and not d.is_private))
      and (p_modes is null or m.game_mode = any(p_modes))
      and (p_formats is null or m.game_format = any(p_formats) or m.game_format is null)
    group by mp.commander_name
  )
  select 'deck', deck_id, deck_name, commander_image_url, games, wins
  from deck_bucket
  union all
  select
    'commander',
    null,
    commander_name,
    (
      select dc.image_url from deck_cards dc
      join decks d2 on d2.id = dc.deck_id
      where dc.card_name = commander_bucket.commander_name and dc.is_commander
        and dc.image_url is not null and not d2.is_private
      limit 1
    ),
    games,
    wins
  from commander_bucket;
$$;

grant execute on function public.global_deck_commander_stats(text[], text[]) to anon, authenticated;

create or replace function public.global_color_and_combo_stats(
  p_modes text[] default null,
  p_formats text[] default null
)
returns table (kind text, colors text[], games bigint, decks bigint)
language sql
security definer
set search_path = public
stable
as $$
  with combo as (
    select
      d.color_identity as colors,
      count(*) filter (where m.counts_in_general_stats is distinct from false) as games,
      count(distinct d.id) as decks
    from decks d
    join match_players mp on mp.deck_id = d.id
    join matches m on m.id = mp.match_id
    where not d.is_private and not d.is_precon
      and public.ist_live_partie(m.id, m.played_at, m.winner_name)
      and (p_modes is null or m.game_mode = any(p_modes))
      and (p_formats is null or m.game_format = any(p_formats) or m.game_format is null)
    group by d.color_identity
  )
  select 'combo', colors, games, decks from combo
  union all
  select 'axis', array[c], sum(games), sum(decks)
  from combo
  cross join lateral unnest(
    case when cardinality(colors) = 0 then array['C'] else colors end
  ) as c
  group by c;
$$;

grant execute on function public.global_color_and_combo_stats(text[], text[]) to anon, authenticated;

create or replace function public.global_overview_stats(
  p_modes text[] default null,
  p_formats text[] default null
)
returns table (
  games bigint,     -- Partien seit dem Live-Tracking
  players bigint,   -- Spieler mit mindestens einem gewerteten Match
  decks bigint      -- angelegte, öffentliche Nicht-Precon-Decks
)
language sql
security definer
set search_path = public
stable
as $$
  with counted_matches as (
    select m.id
    from matches m
    where m.counts_in_general_stats is distinct from false
      and public.ist_live_partie(m.id, m.played_at, m.winner_name)
      and (p_modes is null or m.game_mode = any(p_modes))
      and (p_formats is null or m.game_format = any(p_formats) or m.game_format is null)
  )
  select
    (select count(*) from counted_matches),
    (
      select count(distinct mp.player_id)
      from match_players mp
      join counted_matches cm on cm.id = mp.match_id
      where mp.player_id is not null
    ),
    (
      -- Decks kennen keinen Spielmodus, der Modus-Filter greift hier also bewusst nicht; das
      -- Format kommt dagegen aus decks.format (siehe sql/deck-format-check-2026-09-03.sql).
      select count(*)
      from decks d
      where not d.is_private and not d.is_precon
        and (p_formats is null or d.format = any(p_formats) or d.format is null)
    );
$$;

grant execute on function public.global_overview_stats(text[], text[]) to anon, authenticated;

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
      and public.ist_live_partie(m.id, m.played_at, m.winner_name)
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

grant execute on function public.global_game_stats(text[], text[]) to anon, authenticated;

create or replace function public.deck_public_stats(p_deck_ids uuid[])
returns table (deck_id uuid, games bigint, wins bigint, in_my_group boolean)
language sql
security definer
set search_path = public
stable
as $$
  with auswahl as (
    select
      d.id,
      -- Besitzer teilt eine Gruppe mit mir: dann gelten die Gruppenregeln in der App (R6), die
      -- Zahlen über alle Jahre gibt es für dieses Deck nicht.
      auth.uid() is not null and (
        exists (
          select 1
          from public.group_members a
          join public.group_members b on b.group_id = a.group_id
          where a.user_id = auth.uid() and b.user_id = d.user_id
        )
        or exists (
          select 1
          from public.players dp
          join public.group_members a on a.group_id = dp.group_id
          where dp.id = d.player_id and a.user_id = auth.uid()
        )
      ) as in_my_group
    from public.decks d
    where not d.is_private and d.id = any(p_deck_ids)
  ),
  zeilen as (
    select
      d.id as deck_id,
      -- Dieselbe Sieg-Regel wie isPlayerWinner() in match-utils.ts - wer sie ändert, ändert beide.
      case
        when m.game_mode = 'Two-Headed Giant' then mp.team is not null and mp.team = m.winner_name
        when m.game_mode = 'Archenemy' then
          case
            when m.winner_name = '__OTHERS__' then not coalesce(mp.is_archenemy, false)
            else coalesce(mp.player_name, p.display_name) = m.winner_name
          end
        else coalesce(mp.player_name, p.display_name) = m.winner_name
      end as gewonnen
    from auswahl d
    join public.match_players mp on mp.deck_id = d.id
    join public.matches m on m.id = mp.match_id
    left join public.players p on p.id = mp.player_id
    where not d.in_my_group
      and m.counts_in_general_stats is distinct from false
      and public.ist_live_partie(m.id, m.played_at, m.winner_name)
  )
  select
    d.id as deck_id,
    case when d.in_my_group then null else count(z.deck_id) end as games,
    case when d.in_my_group then null else count(z.deck_id) filter (where z.gewonnen) end as wins,
    d.in_my_group
  from auswahl d
  left join zeilen z on z.deck_id = d.id
  group by d.id, d.in_my_group;
$$;

grant execute on function public.deck_public_stats(uuid[]) to anon, authenticated;

create or replace function public.head_to_head(p_other uuid)
returns table (games integer, my_wins integer, their_wins integer)
language sql
stable
security definer
set search_path = public
as $$
  with gemeinsam as (
    select m.id, m.game_mode::text as game_mode, m.winner_name
      from public.matches m
     where auth.uid() is not null
       and public.ist_live_partie(m.id, m.played_at, m.winner_name)
       and auth.uid() in (select public.match_participant_users(m.id))
       and p_other in (select public.match_participant_users(m.id))
  ),
  sieger as (
    select g.id, coalesce(mp.user_id, pl.user_id) as user_id
      from gemeinsam g
      join public.match_players mp on mp.match_id = g.id
      left join public.players pl on pl.id = mp.player_id
     where case
             when g.game_mode = 'Two-Headed Giant' then mp.team is not null and mp.team = g.winner_name
             when g.game_mode = 'Archenemy' and g.winner_name = '__OTHERS__' then not coalesce(mp.is_archenemy, false)
             else mp.player_name = g.winner_name
           end
  )
  select (select count(*) from gemeinsam)::integer,
         (select count(distinct id) from sieger where user_id = auth.uid())::integer,
         (select count(distinct id) from sieger where user_id = p_other)::integer;
$$;

grant execute on function public.head_to_head(uuid) to authenticated;

notify pgrst, 'reload schema';
