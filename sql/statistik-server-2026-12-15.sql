-- Statistik-Konsolidierung, Schritt 5: Der Server gibt nur noch heraus, was die Regeln erlauben
-- (docs/statistik-konsolidierung-2026-12.md, Regeln R1 und R6). Im Supabase-Dashboard unter
-- "SQL Editor" ausführen. Idempotent.
--
-- 1. my_matches(): MEINE Partien aus allen Gruppen (R1), nur mit Login. Ersetzt
--    public_player_matches(), das JEDEM - auch ohne Login - die komplette Match-Liste eines
--    beliebigen Kontos lieferte, samt gesperrter Jahre und Gegnern. Die App zeigt diese Liste seit
--    Schritt 1 nirgends mehr; gebraucht wurde sie nur noch für "Persönlich > Alle Gruppen" und
--    "Mit Freunden", und dort zählen ohnehin nur Partien, bei denen ich mitgespielt habe.
--    Anders als die alte Funktion liefert sie group_id mit: Damit landet jede Partie im
--    Statistik-Jahr IHRER Gruppe statt in dem der aktiven.
-- 2. public_player_matches() wird entfernt.
-- 3. deck_public_stats() (Stöbern und fremde Profile): je öffentlichem Deck Spiele und Siege über
--    alle Jahre (R6). Für Decks von Personen, mit denen ich in einer Gruppe bin, kommt nur die
--    Markierung in_my_group ohne Zahlen - die rechnet die App nach den Freigaben der Gruppe
--    (stats-access.ts), sonst wäre das Stöbern ein Umweg um die Jahressperre.
--
-- Zurück zum alten Stand: "drop function public.deck_public_stats(uuid[]);", dann
-- sql/oeffentliche-matches-2026-09-23.sql und sql/deck-public-stats-function-2026-08-30.sql
-- erneut ausführen.

-- 1. Meine Partien -------------------------------------------------------------------------------

create or replace function public.my_matches()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(zeile order by zeile->>'played_at' desc), '[]'::jsonb)
  from (
    select
      -- life_log ist groß und wird einzeln geladen (wie MATCH_HISTORY_SELECT in mtg.service.ts).
      (to_jsonb(m) - 'life_log')
      || jsonb_build_object(
        'cubes', (
          select jsonb_build_object('id', c.id, 'name', c.name, 'is_commander', c.is_commander)
          from public.cubes c
          where c.id::text = to_jsonb(m)->>'cube_id'
        ),
        'match_players', (
          select coalesce(jsonb_agg(
            (to_jsonb(mp) - 'deck_id')
            || jsonb_build_object(
              -- Private Decks anderer: weder Name noch ID (wie in der alten Funktion).
              'deck_id', case when d.is_private and d.user_id is distinct from auth.uid() then null else mp.deck_id end,
              'decks', case
                when d.id is null or (d.is_private and d.user_id is distinct from auth.uid()) then null
                else jsonb_build_object(
                  'name', d.name, 'user_id', d.user_id, 'player_id', d.player_id, 'is_precon', d.is_precon
                )
              end,
              'players', jsonb_build_object('display_name', pl.display_name),
              -- Konto hinter dem Spieler: die App benennt darüber Personen auf ihren Profilnamen um
              -- (dieselbe Person heißt je Gruppe anders). Nur Mitspieler meiner eigenen Partien.
              'account_id', pl.user_id
            )
          ), '[]'::jsonb)
          from public.match_players mp
          left join public.decks d on d.id = mp.deck_id
          left join public.players pl on pl.id = mp.player_id
          where mp.match_id = m.id
        )
      ) as zeile
    from public.matches m
    where auth.uid() is not null
      and m.group_id is not null
      and exists (
        select 1
        from public.match_players mp
        join public.players p on p.id = mp.player_id
        where mp.match_id = m.id and p.user_id = auth.uid()
      )
  ) t;
$$;

revoke all on function public.my_matches() from public, anon;
grant execute on function public.my_matches() to authenticated;

-- 2. Öffentliche Match-Liste entfernen ------------------------------------------------------------

drop function if exists public.public_player_matches(uuid);

-- 3. Deck-Zahlen für Fremde -----------------------------------------------------------------------

-- Neue Spalte in_my_group - der Rückgabetyp ändert sich, create or replace reicht dafür nicht.
drop function if exists public.deck_public_stats(uuid[]);

create function public.deck_public_stats(p_deck_ids uuid[])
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
            else p.display_name = m.winner_name
          end
        else p.display_name = m.winner_name
      end as gewonnen
    from auswahl d
    join public.match_players mp on mp.deck_id = d.id
    join public.matches m on m.id = mp.match_id
    join public.players p on p.id = mp.player_id
    where not d.in_my_group
      and m.counts_in_general_stats is distinct from false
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

revoke all on function public.deck_public_stats(uuid[]) from public;
grant execute on function public.deck_public_stats(uuid[]) to anon, authenticated;

notify pgrst, 'reload schema';
