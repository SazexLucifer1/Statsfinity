-- Draft vom 02.08.2026 und Jahresabschluss-Turnier 2026 (Wunsch des Users, 10.12.2026).
-- Im Supabase-Dashboard unter "SQL Editor" ausführen. Idempotent.
--
-- 1. Der Booster-Draft vom 02.08.2026 (Secrets of Strixhaven, 1 gegen 1, Best-of-3) war kein
--    Commander-Draft. Bisher stand an allen 28 Partien das Format "Commander" (Vorgabe beim
--    Speichern), und 19 hatten kein Set, weil von Hand eingetragene Turnierergebnisse das Set des
--    Turniers nicht übernommen haben (im Code behoben). Danach: Format leer (= nur "Draft"), Set an
--    jeder Partie. In Jahreswertung und Meister zählt der Draft ohnehin nicht (das Turnier stand auf
--    "zählt nicht in der Statistik"), und als Draft ohne Commander auch künftig nicht.
--
-- 2. Das Jahresabschluss-Turnier 2026 ist ein Mystery-Booster-Commander-Draft (Mystery Booster
--    Commander Edition, Secret Lair, Oktober 2026). Neu angelegte Turniere tragen das Set schon
--    (YEAR_EVENT_DRAFT_SET in year-quiz-plan.ts); falls das Turnier vor dem Update angelegt wurde,
--    bekommt es das Set hier nachträglich, samt aller schon gespeicherten Partien.

-- 1a. Die Partien des Drafts vom 02.08.2026
update public.matches m
set game_format = null,
    draft_set_id = 'e487c9ce-5e76-4756-bcd0-e4b7db5c38a3',
    draft_set_code = 'sos',
    draft_set_name = 'Secrets of Strixhaven',
    draft_set_released_at = '2026-04-24'
where m.game_mode = 'Draft'
  and m.tournament_match_id is not null
  and (m.played_at at time zone 'Europe/Berlin')::date = date '2026-08-02';

-- 1b. Das Turnier dazu (über seine Tische gefunden)
update public.tournaments t
set game_format = null,
    draft_set = jsonb_build_object(
      'id', 'e487c9ce-5e76-4756-bcd0-e4b7db5c38a3',
      'code', 'sos',
      'name', 'Secrets of Strixhaven',
      'releasedAt', '2026-04-24',
      'set_type', 'expansion'
    )
where t.game_mode = 'Draft'
  and t.id in (
    select tm.tournament_id
    from public.tournament_matches tm
    join public.matches m on m.tournament_match_id = tm.id
    where (m.played_at at time zone 'Europe/Berlin')::date = date '2026-08-02'
  );

-- 2a. Jahresabschluss-Turnier 2026: Set nachtragen (Name aus quiz.tournament.name, beide Sprachen)
update public.tournaments t
set game_format = 'Commander',
    draft_set = jsonb_build_object(
      'id', 'a4135564-9f37-4aaf-963a-90666f843e0d',
      'code', 'mbc',
      'name', 'Mystery Booster Commander Edition',
      'releasedAt', '2026-10-19',
      'set_type', 'draft_innovation'
    )
where t.game_mode = 'Draft'
  and t.name in ('Jahresabschluss-Draft 2026', 'Year-end draft 2026');

-- 2b. ... und an seinen schon gespeicherten Partien
update public.matches m
set game_format = 'Commander',
    draft_set_id = 'a4135564-9f37-4aaf-963a-90666f843e0d',
    draft_set_code = 'mbc',
    draft_set_name = 'Mystery Booster Commander Edition',
    draft_set_released_at = '2026-10-19'
where m.tournament_match_id in (
  select tm.id
  from public.tournament_matches tm
  join public.tournaments t on t.id = tm.tournament_id
  where t.game_mode = 'Draft'
    and t.name in ('Jahresabschluss-Draft 2026', 'Year-end draft 2026')
);

-- Kontrolle: sollte 28 Partien mit sos und leerem Format zeigen
select game_format, draft_set_code, count(*)
from public.matches
where game_mode = 'Draft' and (played_at at time zone 'Europe/Berlin')::date = date '2026-08-02'
group by 1, 2;
