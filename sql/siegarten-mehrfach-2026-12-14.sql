-- Siegarten als Mehrfachauswahl und neue Siegart "Selbst verschuldet" (Wunsch des Users,
-- 14.12.2026: oft ist es eine Mischung, z. B. Kampf plus Drain; und Gegner töten sich öfter selbst,
-- etwa über Lebenszahlungen). Im Supabase-Dashboard unter "SQL Editor" ausführen; idempotent.
-- Setzt sql/siegarten-erweitert-2026-10-21.sql voraus.
--
-- matches.win_conditions hält alle gewählten Siegarten (Reihenfolge wie WIN_CONDITIONS in
-- models.ts). matches.win_condition bleibt und bekommt weiter die erste - ältere Auswertungen und
-- Partien von vorher lesen nur sie.
--
-- Fehlt diese Migration, speichert die App nur die erste Siegart, und "Selbst verschuldet" wird
-- als "Anderes" gespeichert (MtgService.addMatch).

alter table public.matches drop constraint if exists matches_win_condition_check;
alter table public.matches
  add constraint matches_win_condition_check
  check (
    win_condition is null
    or win_condition in (
      'combat', 'commander_damage', 'effect_damage', 'poison', 'combo',
      'alt_win', 'mill', 'control', 'concede', 'self_inflicted', 'other'
    )
  );

alter table public.matches add column if not exists win_conditions text[];

alter table public.matches drop constraint if exists matches_win_conditions_check;
alter table public.matches
  add constraint matches_win_conditions_check
  check (
    win_conditions is null
    or win_conditions <@ array[
      'combat', 'commander_damage', 'effect_damage', 'poison', 'combo',
      'alt_win', 'mill', 'control', 'concede', 'self_inflicted', 'other'
    ]::text[]
  );

-- Bisherige Partien: die eine Siegart als Liste mit einem Eintrag.
update public.matches
set win_conditions = array[win_condition]
where win_condition is not null and win_conditions is null;

comment on column public.matches.win_condition is
  'Erste gewählte Siegart (combat, commander_damage, effect_damage, poison, combo, alt_win, mill, control, concede, self_inflicted, other); null = unbekannt.';
comment on column public.matches.win_conditions is
  'Alle gewählten Siegarten (Mehrfachauswahl seit 14.12.2026); null = unbekannt. win_condition hält die erste davon.';
