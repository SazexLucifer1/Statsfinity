-- Jahresquiz: anlegen darf nur der Gruppenadmin (Besitzer der Gruppe), Wunsch des Users 09.12.2026.
-- Alle anderen Mitglieder treten nur bei. Die App prüft das schon selbst (YearQuizService.canCreate),
-- diese Policy sichert es zusätzlich in der Datenbank ab. Von Hand im Supabase-SQL-Editor ausführen.
drop policy if exists year_quizzes_insert on public.year_quizzes;
create policy year_quizzes_insert on public.year_quizzes
  for insert with check (
    created_by = auth.uid()
    and exists (
      select 1 from public.group_members gm
      where gm.group_id = year_quizzes.group_id
        and gm.user_id = auth.uid()
        and gm.role = 'owner'
    )
  );
