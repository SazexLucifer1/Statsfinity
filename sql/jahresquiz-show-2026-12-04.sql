-- Jahresquiz als Spielshow (Wunsch des Users, 04.12.2026). Baut auf sql/jahresquiz-2026-11-28.sql
-- auf - das muss vorher gelaufen sein. Im Supabase-Dashboard unter "SQL Editor" ausführen, komplett
-- idempotent. Ohne dieses Skript zeigt die Quiz-Seite einen Hinweis.
--
-- Ablauf: Lobby (Quizmaster schließt sie mit "Start") → Runde 1 Multiple Choice (Auflösung nach
-- jeder Frage) → Zwischenstand → Runde 2 "Wer bin ich" mit Buzzer → Zwischenstand → Runde 3
-- Artwork-Rätsel mit Buzzer → Endergebnis → Pods (Quizsieger teilt ein, Quizmaster bestätigt)
-- → Turnier → Siegerehrung (erst Jahres-Awards, dann Turniersieger und Jahresrangliste).
--
-- Neu:
--   year_quizzes           locked, big_screen, stage, round, pods_confirmed, ceremony_step (je
--                          Award zwei Schritte, dann Turniersieger, dann Jahresrangliste), awards,
--                          weitere Status-Werte
--   year_quiz_solutions    secrets - Hinweise, Artwork, Lösung als Text (nur Quizmaster-Konto:
--                          Pult und Fernseher, kein Handy)
--   year_quiz_buzzes       ein Buzz je Spieler und Frage, Urteil und Punkte setzt der Quizmaster
--   year_quiz_votes        geheime Abstimmung der Awards - KEINE Policy, nur über Funktionen

-- --- year_quizzes ---------------------------------------------------------------------------
alter table public.year_quizzes add column if not exists locked boolean not null default false;
alter table public.year_quizzes add column if not exists big_screen boolean not null default false;
alter table public.year_quizzes add column if not exists stage integer not null default 0;
alter table public.year_quizzes add column if not exists round jsonb;
alter table public.year_quizzes add column if not exists pods_confirmed boolean not null default false;
alter table public.year_quizzes add column if not exists ceremony_step integer not null default -1;
alter table public.year_quizzes add column if not exists awards jsonb not null default '[]'::jsonb;

alter table public.year_quizzes drop constraint if exists year_quizzes_status_check;
alter table public.year_quizzes add constraint year_quizzes_status_check
  check (status in ('lobby', 'question', 'reveal', 'review', 'finished', 'standings', 'pods', 'ceremony'));

-- --- year_quiz_solutions ----------------------------------------------------------------------
alter table public.year_quiz_solutions add column if not exists secrets jsonb not null default '[]'::jsonb;

-- --- Antworten: nur solange die Frage offen UND noch nicht aufgelöst ist -----------------------
create or replace function public.year_quiz_open_question(p_quiz uuid, p_index integer)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from year_quizzes q
    where q.id = p_quiz and q.status = 'question' and q.current_index = p_index
      and coalesce(q.revealed -> p_index, 'null'::jsonb) = 'null'::jsonb
  );
$$;

-- --- Lobby schließen: danach keine neuen Namen mehr ---------------------------------------------
-- Wer schon einen Namen hat, findet ihn über user_id wieder (Verbindung verloren, Handy neu).
create or replace function public.year_quiz_claim(p_quiz uuid, p_name text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not year_quiz_member(p_quiz) then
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

drop policy if exists year_quiz_participants_insert on public.year_quiz_participants;
create policy year_quiz_participants_insert on public.year_quiz_participants
  for insert with check (
    year_quiz_host(quiz_id)
    or (
      user_id = auth.uid() and year_quiz_member(quiz_id)
      and not exists (select 1 from year_quizzes q where q.id = quiz_id and q.locked)
    )
  );

-- --- Buzzer -------------------------------------------------------------------------------------
create table if not exists public.year_quiz_buzzes (
  quiz_id uuid not null,
  question_index integer not null check (question_index >= 0),
  participant text not null,
  buzzed_at timestamptz not null default now(),
  -- null = noch nicht bewertet, true = richtig, false = falsch (darf in dieser Frage nicht mehr)
  verdict boolean,
  points integer,
  primary key (quiz_id, question_index, participant),
  foreign key (quiz_id, participant)
    references public.year_quiz_participants (quiz_id, name) on delete cascade on update cascade
);

alter table public.year_quiz_buzzes enable row level security;

-- Buzzern darf man, solange die Buzzer-Frage offen und gestartet ist und gerade niemand dran ist.
create or replace function public.year_quiz_can_buzz(p_quiz uuid, p_index integer)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from year_quizzes q
    where q.id = p_quiz and q.status = 'question' and q.current_index = p_index
      and coalesce(q.revealed -> p_index, 'null'::jsonb) = 'null'::jsonb
      and coalesce(q.questions -> p_index ->> 'mode', '') in ('whoami', 'artwork')
      and q.round ->> 'startedAt' is not null
  ) and not exists (
    select 1 from year_quiz_buzzes b
    where b.quiz_id = p_quiz and b.question_index = p_index and b.verdict is null
  );
$$;

drop policy if exists year_quiz_buzzes_select on public.year_quiz_buzzes;
create policy year_quiz_buzzes_select on public.year_quiz_buzzes
  for select using (year_quiz_member(quiz_id));

drop policy if exists year_quiz_buzzes_insert on public.year_quiz_buzzes;
create policy year_quiz_buzzes_insert on public.year_quiz_buzzes
  for insert with check (
    year_quiz_host(quiz_id)
    or (
      verdict is null and points is null
      and year_quiz_can_buzz(quiz_id, question_index)
      and exists (
        select 1 from year_quiz_participants p
        where p.quiz_id = year_quiz_buzzes.quiz_id
          and p.name = year_quiz_buzzes.participant
          and p.user_id = auth.uid()
      )
    )
  );

drop policy if exists year_quiz_buzzes_update on public.year_quiz_buzzes;
create policy year_quiz_buzzes_update on public.year_quiz_buzzes
  for update using (year_quiz_host(quiz_id)) with check (year_quiz_host(quiz_id));

drop policy if exists year_quiz_buzzes_delete on public.year_quiz_buzzes;
create policy year_quiz_buzzes_delete on public.year_quiz_buzzes
  for delete using (year_quiz_host(quiz_id));

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'year_quiz_buzzes'
  ) then
    alter publication supabase_realtime add table public.year_quiz_buzzes;
  end if;
end $$;

-- --- Punkte (steht ZWEIMAL: hier und quizScores() in src/app/year-quiz.ts) ----------------------
-- Multiple Choice: 1 Punkt je richtiger Antwort einer aufgelösten Frage.
-- Buzzer-Runden: die Punkte, die der Quizmaster beim "Richtig" an den Buzz geschrieben hat.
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
      where b.quiz_id = p.quiz_id and b.participant = p.name and b.verdict
    ), 0)
  from year_quiz_participants p
  where p.quiz_id = p_quiz;
$$;

-- --- Pods: Entwurf des Quizsiegers, Bestätigung durch den Quizmaster -----------------------------
create or replace function public.year_quiz_set_pods(p_quiz uuid, p_pods jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_quiz year_quizzes;
  v_best bigint;
  v_mine bigint;
begin
  select * into v_quiz from year_quizzes where id = p_quiz;
  if v_quiz.id is null then
    return false;
  end if;
  if v_quiz.created_by is distinct from auth.uid() then
    if v_quiz.status <> 'pods' or v_quiz.pods_confirmed then
      return false;
    end if;
    select max(points), max(points) filter (where user_id = auth.uid())
      into v_best, v_mine from year_quiz_points(p_quiz);
    if v_mine is null or v_mine < v_best then
      return false;
    end if;
  end if;
  update year_quizzes set pods = p_pods where id = p_quiz;
  return true;
end $$;

grant execute on function public.year_quiz_set_pods(uuid, jsonb) to authenticated;

-- --- Geheime Abstimmung der Jahres-Awards -------------------------------------------------------
-- Keine Policy: niemand liest die Tabelle direkt, auch nicht der Quizmaster. Wer wen gewählt hat,
-- gibt keine Funktion heraus; Ergebnisse erst, wenn die Kategorie in der Siegerehrung dran ist.
create table if not exists public.year_quiz_votes (
  quiz_id uuid not null references public.year_quizzes(id) on delete cascade,
  category integer not null check (category >= 0),
  voter uuid not null references auth.users(id) on delete cascade,
  choice text not null,
  voted_at timestamptz not null default now(),
  primary key (quiz_id, category, voter)
);

alter table public.year_quiz_votes enable row level security;

create or replace function public.year_quiz_vote(p_quiz uuid, p_category integer, p_choice text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_quiz year_quizzes;
  v_me text;
begin
  select * into v_quiz from year_quizzes where id = p_quiz;
  if v_quiz.id is null or auth.uid() is null or v_quiz.ceremony_step >= 0 then
    return false;
  end if;
  if coalesce(v_quiz.awards -> p_category ->> 'type', '') <> 'vote' then
    return false;
  end if;
  select name into v_me from year_quiz_participants
    where quiz_id = p_quiz and user_id = auth.uid();
  if v_me is null or v_me = p_choice then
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

-- Stimmenzahl je Kategorie und die eigene Stimme - ohne zu verraten, wer wen gewählt hat.
create or replace function public.year_quiz_vote_status(p_quiz uuid)
returns table (category integer, votes bigint, mine text)
language sql stable security definer set search_path = public as $$
  select v.category, count(*), max(v.choice) filter (where v.voter = auth.uid())
  from year_quiz_votes v
  where v.quiz_id = p_quiz and year_quiz_member(p_quiz)
  group by v.category;
$$;

-- Ergebnis einer Kategorie erst, wenn ihr Sieger in der Siegerehrung enthüllt wird: je Award zwei
-- Schritte (2k = Titel mit Trommelwirbel, 2k+1 = Sieger).
create or replace function public.year_quiz_vote_results(p_quiz uuid)
returns table (category integer, choice text, votes bigint)
language sql stable security definer set search_path = public as $$
  select v.category, v.choice, count(*)
  from year_quiz_votes v
  join year_quizzes q on q.id = v.quiz_id
  where v.quiz_id = p_quiz and year_quiz_member(p_quiz) and v.category * 2 + 1 <= q.ceremony_step
  group by v.category, v.choice;
$$;

grant execute on function public.year_quiz_vote(uuid, integer, text) to authenticated;
grant execute on function public.year_quiz_vote_status(uuid) to authenticated;
grant execute on function public.year_quiz_vote_results(uuid) to authenticated;
grant execute on function public.year_quiz_points(uuid) to authenticated;
