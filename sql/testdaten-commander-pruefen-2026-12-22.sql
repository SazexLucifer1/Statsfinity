-- NUR ANSEHEN, ändert nichts (ein einziges select).
-- Im Supabase-SQL-Editor ausführen.
--
-- Frage: Aus welcher Gruppe kommen die Partien mit Atraxa, Edgar Markov, Meren und Krenko, die in
-- der weltweiten Statistik ganz oben stehen, ohne dass dazu ein Deck in der Deck-Rangliste steht?
-- Je Gruppe eine Zeile, die mit den meisten solcher Partien zuerst. Eine echte Runde erkennt man
-- an bekannten Spielern und verteilten Tagen, Testpartien an fremden Namen und wenigen Tagen.

select
  coalesce(g.name, '(Freundesspiel ohne Gruppe)')          as gruppe,
  (select pr.display_name from public.profiles pr
    where pr.id = g.created_by)                            as angelegt_von,
  count(distinct m.id)                                     as partien_mit_diesen_commandern,
  (select count(*) from public.matches x
    where x.group_id is not distinct from m.group_id)      as partien_der_gruppe_insgesamt,
  string_agg(distinct mp.commander_name, ' | ')            as commander,
  string_agg(distinct coalesce(mp.player_name, p.display_name), ', ') as spieler,
  count(*) filter (where mp.deck_id is null)               as eintraege_ohne_deck,
  count(distinct m.played_at::date)                        as verschiedene_tage,
  min(m.played_at)::date                                   as erste_partie,
  max(m.played_at)::date                                   as letzte_partie
from public.match_players mp
join public.matches m on m.id = mp.match_id
left join public.players p on p.id = mp.player_id
left join public.groups g on g.id = m.group_id
where mp.commander_name in (
  'Atraxa, Praetors'' Voice', 'Edgar Markov', 'Meren of Clan Nel Toth', 'Krenko, Mob Boss'
)
  and m.counts_in_general_stats is distinct from false
group by m.group_id, g.name, g.created_by
order by partien_mit_diesen_commandern desc;
