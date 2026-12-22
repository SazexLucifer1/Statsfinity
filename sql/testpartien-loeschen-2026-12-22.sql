-- Löscht die 34 Testpartien, die in der weltweiten Statistik Atraxa, Krenko und Meren nach oben
-- gebracht haben (gefunden mit sql/testdaten-commander-pruefen-2026-12-22.sql, Freigabe des Users
-- am 22.12.2026):
--   * die Gruppe "Bracket Test" (angelegt von "Tester") samt ihrer 24 Partien,
--   * die 10 Freundesspiele zwischen "Designtest7938", "Freund Max" und "Freundin Eva".
--
-- Im Supabase-SQL-Editor als Ganzes ausführen. Ein einziger DO-Block und damit atomar: Passt eine
-- Zahl nicht genau, bricht er mit "Abbruch: ..." ab und es ist NICHTS gelöscht.
-- Andere Gruppen (auch "MTG Runde") kommen nirgends vor. Konten und ihre Decks bleiben stehen.

do $$
declare
  gruppen    uuid[];
  spieler    uuid[];
  freundes   uuid[];
  anzahl     int;
  vorher     int;  -- alle übrigen Partien der App, vor dem Löschen
  nachher    int;
begin
  select coalesce(array_agg(g.id), '{}') into gruppen
    from public.groups g join public.profiles pr on pr.id = g.created_by
   where g.name = 'Bracket Test' and pr.display_name = 'Tester';
  if cardinality(gruppen) <> 1 then
    raise exception 'Abbruch: % Gruppen "Bracket Test" von "Tester" gefunden, erwartet 1', cardinality(gruppen);
  end if;

  select count(*) into anzahl from public.matches where group_id = any (gruppen);
  if anzahl <> 24 then
    raise exception 'Abbruch: "Bracket Test" hat % Partien, erwartet 24', anzahl;
  end if;

  -- Nur die vier Testspieler dürfen in dieser Gruppe vorkommen.
  if exists (select 1 from public.players
              where group_id = any (gruppen)
                and display_name not in ('Tester', 'Anna', 'Ben', 'Clara')) then
    raise exception 'Abbruch: in "Bracket Test" steht ein unbekannter Spieler';
  end if;

  -- Freundesspiele: ohne Gruppe, mit Designtest7938, und niemand außer den drei Testnamen dabei.
  select coalesce(array_agg(m.id), '{}') into freundes
    from public.matches m
   where m.group_id is null
     and exists (select 1 from public.match_players mp
                  where mp.match_id = m.id and mp.player_name = 'Designtest7938')
     and not exists (select 1 from public.match_players mp
                      where mp.match_id = m.id
                        and coalesce(mp.player_name, '') not in
                            ('Designtest7938', 'Freund Max', 'Freundin Eva'));
  if cardinality(freundes) <> 10 then
    raise exception 'Abbruch: % Freundesspiele von "Designtest7938" gefunden, erwartet 10', cardinality(freundes);
  end if;

  select count(*) - 34 into vorher from public.matches;

  select coalesce(array_agg(id), '{}') into spieler from public.players where group_id = any (gruppen);

  delete from public.matches where id = any (freundes);       -- match_players per CASCADE

  delete from public.tournaments where group_id = any (gruppen);
  delete from public.live_game_sessions where group_id = any (gruppen);
  delete from public.matches where group_id = any (gruppen);
  -- Decks eines Kontos behalten: nur vom Spieler lösen, sonst löscht der Spieler sie mit (CASCADE).
  update public.decks set player_id = null where player_id = any (spieler) and user_id is not null;
  delete from public.cubes where group_id = any (gruppen);
  delete from public.player_backgrounds where group_id = any (gruppen) or player_id = any (spieler);
  delete from public.group_invites where group_id = any (gruppen);
  delete from public.players where id = any (spieler);
  delete from public.group_members where group_id = any (gruppen);
  delete from public.groups where id = any (gruppen);

  select count(*) into nachher from public.matches;
  if nachher <> vorher then
    raise exception 'Abbruch: es wären % statt 34 Partien gelöscht worden', vorher + 34 - nachher;
  end if;
end $$;

-- Kontrolle: test_gruppe und test_freundesspiele müssen 0 sein, mtg_runde unverändert (529 am 22.12.2026,
-- mehr, wenn seitdem gespielt wurde).
select
  (select count(*) from public.groups where name = 'Bracket Test') as test_gruppe,
  (select count(distinct m.id) from public.matches m
     join public.match_players mp on mp.match_id = m.id
    where m.group_id is null and mp.player_name = 'Designtest7938') as test_freundesspiele,
  (select count(*) from public.matches m
     join public.groups g on g.id = m.group_id
    where g.name = 'MTG Runde') as mtg_runde;
