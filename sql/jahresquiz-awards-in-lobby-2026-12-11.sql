-- Jahresquiz: Teilnehmer schlagen in der Lobby weitere Award-Kategorien vor (Wunsch des Users,
-- 11.12.2026). Bis zum Quizstart darf jeder mit Teilnehmer-Zeile (Mitspieler mit Handy und der
-- Quizmaster) eine eigene Abstimm-Kategorie an year_quizzes.awards anhängen. year_quizzes selbst
-- darf nur der Quizmaster ändern - deshalb eine SECURITY-DEFINER-Funktion, die genau das eine
-- erlaubt. Von Hand im Supabase-SQL-Editor ausführen.
create or replace function public.year_quiz_add_award(p_quiz uuid, p_text text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_text text := btrim(coalesce(p_text, ''));
  v_quiz year_quizzes;
begin
  if auth.uid() is null or v_text = '' or length(v_text) > 60 then
    return false;
  end if;
  select * into v_quiz from year_quizzes where id = p_quiz for update;
  if v_quiz.id is null or v_quiz.status <> 'lobby' then
    return false;
  end if;
  if not exists (
    select 1 from year_quiz_participants where quiz_id = p_quiz and user_id = auth.uid()
  ) then
    return false;
  end if;
  -- Eigene Kategorie mit gleichem Text (ohne Groß-/Kleinschreibung) gibt es schon
  if exists (
    select 1 from jsonb_array_elements(coalesce(v_quiz.awards, '[]'::jsonb)) a
    where lower(a ->> 'text') = lower(v_text)
  ) then
    return true;
  end if;
  update year_quizzes
    set awards = coalesce(awards, '[]'::jsonb) || jsonb_build_array(
      jsonb_build_object('type', 'vote', 'text', v_text)
    )
    where id = p_quiz;
  return true;
end $$;

grant execute on function public.year_quiz_add_award(uuid, text) to authenticated;
