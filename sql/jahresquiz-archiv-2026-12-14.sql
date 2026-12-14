-- Jahresquiz-Archiv (Wunsch des Users, 14.12.2026): Im Statistik-Tab stehen alle Quizze der Gruppe
-- zum Nachschauen (year-quiz-archive/), ein neues Quiz löscht das alte nicht.
-- Von Hand im Supabase-SQL-Editor ausführen.

-- 1. Für welches Jahr ein Quiz ist (Auswahl beim Anlegen). Ältere Quizze: null, die App nimmt dann
--    das Jahr der Erstellung (im Januar das Vorjahr).
alter table public.year_quizzes add column if not exists year integer;

-- 2. Lösungen und Hinweise (year_quiz_solutions) liest sonst nur der Quizmaster. Ist ein Quiz
--    vorbei - Siegerehrung erreicht oder ein neueres Quiz in der Gruppe -, bekommt sie jedes
--    Mitglied der Gruppe zum Nachschauen. Ein laufendes Quiz verrät nichts.
create or replace function public.year_quiz_archive_secrets(p_quiz uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('solutions', s.solutions, 'secrets', s.secrets)
  from year_quiz_solutions s
  join year_quizzes q on q.id = s.quiz_id
  where s.quiz_id = p_quiz
    and is_group_member(q.group_id)
    and (
      q.status in ('ceremony', 'finished')
      or exists (
        select 1 from year_quizzes n
        where n.group_id = q.group_id and n.created_at > q.created_at
      )
    );
$$;

grant execute on function public.year_quiz_archive_secrets(uuid) to authenticated;

-- 3. Löschen darf neben dem Quizmaster auch der Gruppenadmin (Knopf im Archiv).
drop policy if exists year_quizzes_delete on public.year_quizzes;
create policy year_quizzes_delete on public.year_quizzes
  for delete using (
    created_by = auth.uid()
    or exists (
      select 1 from public.group_members gm
      where gm.group_id = year_quizzes.group_id
        and gm.user_id = auth.uid()
        and gm.role = 'owner'
    )
  );
