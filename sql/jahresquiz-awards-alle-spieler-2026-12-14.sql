-- Jahresquiz: bei den Awards stehen alle Spieler der Gruppe zur Wahl, nicht nur die
-- Teilnehmer des Abends (Wunsch des Users, 14.12.2026).
-- Ersetzt year_quiz_vote() aus sql/jahresquiz-quizmaster-awards-2026-12-04.sql; geändert ist nur
-- die Prüfung der Wahl: Teilnehmer ODER Spieler der Gruppe des Quiz.
-- Ohne dieses Skript stehen in der App weiter nur die Teilnehmer zur Wahl.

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
  if not exists (select 1 from year_quiz_participants where quiz_id = p_quiz and name = p_choice)
     and not exists (select 1 from players where group_id = v_quiz.group_id and display_name = p_choice)
  then
    return false;
  end if;
  insert into year_quiz_votes (quiz_id, category, voter, choice)
    values (p_quiz, p_category, auth.uid(), p_choice)
    on conflict (quiz_id, category, voter)
    do update set choice = excluded.choice, voted_at = now();
  return true;
end $$;

grant execute on function public.year_quiz_vote(uuid, integer, text) to authenticated;
