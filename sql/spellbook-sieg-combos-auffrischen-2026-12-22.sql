-- Die Sieg-Combos des Deck-Checks werden wieder aufgefrischt.
--
-- spellbook_winning_combos ist eine gespeicherte Ansicht: Neue Combos aus dem Nachtlauf kommen dort
-- erst an, wenn refresh_spellbook_winning_combos() durchläuft. In allen geprüften Protokollen seit dem
-- 24.09.2026 brach genau das mit "canceling statement due to statement timeout" ab: Über die API gilt
-- für jede Anfrage ein Zeitlimit von wenigen Sekunden, der Neuaufbau braucht länger.
--
-- Zwei Änderungen an der Funktion, sonst nichts:
--   * eigenes Zeitlimit von 2 Minuten. PostgREST (die API von Supabase) übernimmt ein an der Funktion
--     hinterlegtes statement_timeout für ihren Aufruf. Alle anderen Anfragen behalten ihr Limit.
--   * "concurrently": Der Deck-Check kann die Ansicht während des Auffrischens weiter lesen. Den dafür
--     nötigen eindeutigen Index auf combo_id gibt es bereits.
--
-- Im Supabase-SQL-Editor als Ganzes ausführen, mehrfach ausführen schadet nicht.

create or replace function public.refresh_spellbook_winning_combos()
returns void
language plpgsql
security definer
set search_path = public
set statement_timeout = '2min'
as $$
begin
  refresh materialized view concurrently public.spellbook_winning_combos;
end;
$$;

-- Aufrufen darf sie weiter nur der Nachtlauf (siehe sql/sicherheit-rechte-2026-12-09.sql).
revoke all on function public.refresh_spellbook_winning_combos() from public, anon, authenticated;
grant execute on function public.refresh_spellbook_winning_combos() to service_role;

notify pgrst, 'reload schema';

-- Gleich einmal auffrischen, statt auf die Nacht zu warten.
select public.refresh_spellbook_winning_combos();

-- Kontrolle: fehlende_combos muss 0 sein.
select
  (select count(*) from public.spellbook_winning_combos) as sieg_combos,
  (select count(*)
     from public.spellbook_combos c
     join public.spellbook_combo_cardlists cl on cl.combo_id = c.id
    where exists (
            select 1 from unnest(c.produces) as p
             where p ~* public.spellbook_winning_combo_muster()
               and p !~* public.spellbook_sieg_ausnahme())
      and not exists (
            select 1 from public.spellbook_winning_combos w where w.combo_id = c.id)
  ) as fehlende_combos;
