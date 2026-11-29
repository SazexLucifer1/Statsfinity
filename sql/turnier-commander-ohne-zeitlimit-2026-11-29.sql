-- Turnier: Commander je Teilnehmer und Turniere ohne Zeitlimit (Wunsch des Users, 29.11.2026,
-- Jahresabschluss mit Mystery-Booster-Commander-Draft).
--
-- Im Supabase-Dashboard unter "SQL Editor" ausführen, komplett idempotent. Ohne das Skript laufen
-- Turniere wie bisher: kein Commander-Feld, Zeitlimit wie gehabt.
--
-- 1. Jeder Teilnehmer stellt im Turnier seinen (gedrafteten) Commander ein. Der Tracker übernimmt
--    ihn in jedes Spiel dieses Turniers. Neue Policy braucht es nicht: Ändern dürfen die eigene Zeile
--    schon heute der Spieler selbst, der Organisator und der Gruppen-Host
--    (sql/security-fixes-2026-08-26.sql, "self, organizer or host can update participants").
alter table public.tournament_participants add column if not exists commander_name text;
alter table public.tournament_participants add column if not exists partner_commander_name text;

-- 2. round_length_minutes = 0 heißt "kein Zeitlimit". Eine vorhandene Prüfung "> 0" würde das
--    verbieten - deshalb jede Prüfung auf diese Spalte durch ">= 0" ersetzen.
do $$
declare
  c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace ns on ns.oid = rel.relnamespace
    where ns.nspname = 'public' and rel.relname = 'tournaments' and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%round_length_minutes%'
  loop
    execute format('alter table public.tournaments drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.tournaments drop constraint if exists tournaments_round_length_nonnegative;
alter table public.tournaments
  add constraint tournaments_round_length_nonnegative check (round_length_minutes >= 0);
