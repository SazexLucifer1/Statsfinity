-- Mehr Zeit fürs nächtliche Auffrischen der Gewinn-Combos (spellbook_winning_combos).
-- Im Supabase-SQL-Editor ausführen. Idempotent.
--
-- WAS KAPUTT WAR: Teil 3 des Spellbook-Nachtlaufs ruft refresh_spellbook_winning_combos() über die
-- Supabase-Schnittstelle auf und brach dort nach rund 8 Sekunden mit "canceling statement due to
-- statement timeout" ab - in jedem geprüften Lauf seit mindestens 29.11.2026. Der Lauf blieb dabei grün, weil
-- ein Fehlschlag hier nur eine Warnung ist. Folge: Neue Combos fehlten in der Zählung der Win Cons.
--
-- Die Zeitgrenze gilt nur für diese eine Funktion, alle anderen Abfragen behalten ihre. PostgREST
-- liest die Einstellung aus der Funktion und setzt sie vor dem Aufruf.
alter function public.refresh_spellbook_winning_combos() set statement_timeout = '5min';

-- PostgREST merkt sich die Funktionen samt Einstellungen, deshalb neu einlesen lassen.
notify pgrst, 'reload schema';

-- Einmal sofort nachholen, statt auf den nächsten Nachtlauf zu warten.
select public.refresh_spellbook_winning_combos();
