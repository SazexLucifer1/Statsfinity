-- Jahresquiz: Quizmaster spielt nicht mit, Awards auch für sich selbst (Wunsch des Users, 04.12.2026)
--
-- Nach sql/jahresquiz-show-2026-12-04.sql im Supabase-SQL-Editor ausführen. Idempotent.
--
-- 1. Der Quizmaster moderiert und spielt im Quiz nicht mit. Bei Awards und Draft-Turnier ist er
--    dabei: Die App legt für ihn eine Teilnehmer-Zeile mit seinem Spielernamen und seiner user_id
--    an und nimmt sie aus Quiz, Punkten und Rangliste heraus. Einen Quiz-Namen beanspruchen kann
--    er deshalb nicht mehr.
-- 2. Bei den Awards darf jeder auch für sich selbst stimmen. Geheim bleibt es wie bisher.

create or replace function public.year_quiz_claim(p_quiz uuid, p_name text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not year_quiz_member(p_quiz) or year_quiz_host(p_quiz) then
    return false;
  end if;
  if exists (select 1 from year_quizzes where id = p_quiz and locked) then
    return false;
  end if;
  if not exists (
    select 1 from year_quiz_participants
    where quiz_id = p_quiz and name = p_name and user_id is null
  ) then
    return false;
  end if;
  update year_quiz_participants set user_id = null
    where quiz_id = p_quiz and user_id = auth.uid();
  update year_quiz_participants set user_id = auth.uid()
    where quiz_id = p_quiz and name = p_name and user_id is null;
  return true;
end $$;

grant execute on function public.year_quiz_claim(uuid, text) to authenticated;

create or replace function public.year_quiz_vote(p_quiz uuid, p_category integer, p_choice text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_quiz year_quizzes;
begin
  select * into v_quiz from year_quizzes where id = p_quiz;
  if v_quiz.id is null or auth.uid() is null or v_quiz.ceremony_step >= 0 then
    return false;
  end if;
  if coalesce(v_quiz.awards -> p_category ->> 'type', '') <> 'vote' then
    return false;
  end if;
  -- Abstimmen darf, wer eine Teilnehmer-Zeile hat - Mitspieler und der Quizmaster
  if not exists (
    select 1 from year_quiz_participants where quiz_id = p_quiz and user_id = auth.uid()
  ) then
    return false;
  end if;
  if p_choice is null then
    delete from year_quiz_votes where quiz_id = p_quiz and category = p_category and voter = auth.uid();
    return true;
  end if;
  if not exists (select 1 from year_quiz_participants where quiz_id = p_quiz and name = p_choice) then
    return false;
  end if;
  insert into year_quiz_votes (quiz_id, category, voter, choice)
    values (p_quiz, p_category, auth.uid(), p_choice)
    on conflict (quiz_id, category, voter)
    do update set choice = excluded.choice, voted_at = now();
  return true;
end $$;

grant execute on function public.year_quiz_vote(uuid, integer, text) to authenticated;
