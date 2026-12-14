-- Jahresquiz: Strafpunkte für falsche Buzzer-Antworten (Wunsch des Users, 15.12.2026).
--
-- Die App schreibt beim "Falsch" jetzt -1 in year_quiz_buzzes.points (vorher null). Die Punkte
-- je Teilnehmer stehen zweimal: im Client (quizScores() in src/app/year-quiz.ts) und hier in
-- year_quiz_points(), das year_quiz_set_pods() für die Prüfung "nur der Quizsieger verteilt Pods"
-- liest. Diese Fassung zählt deshalb die Punkte jedes beurteilten Buzzes, nicht nur der richtigen.
-- Ältere Quizze haben bei falschen Buzzes null und behalten ihr Ergebnis.
--
-- Ohne diese Migration zeigt die App die Strafpunkte trotzdem an; nur die Sieger-Prüfung beim
-- Pod-Verteilen rechnet dann noch ohne Abzug.

create or replace function public.year_quiz_points(p_quiz uuid)
returns table (name text, user_id uuid, points bigint)
language sql stable security definer set search_path = public as $$
  select p.name, p.user_id,
    coalesce((
      select count(*) from year_quiz_answers a
      join year_quizzes q on q.id = a.quiz_id
      where a.quiz_id = p.quiz_id and a.participant = p.name
        and coalesce(q.questions -> a.question_index ->> 'mode', '') = ''
        and jsonb_typeof(q.revealed -> a.question_index) = 'number'
        and (q.revealed ->> a.question_index)::int = a.choice
    ), 0)
    + coalesce((
      select sum(b.points) from year_quiz_buzzes b
      where b.quiz_id = p.quiz_id and b.participant = p.name and b.verdict is not null
    ), 0)
  from year_quiz_participants p
  where p.quiz_id = p_quiz;
$$;

grant execute on function public.year_quiz_points(uuid) to authenticated;
