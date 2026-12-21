-- Inhaltsmeldungen (Wunsch des Users, 21.12.2026)
--
-- Das Formular „Inhalt melden“ (Art. 16 DSA) hat bisher eine fertige E-Mail im Mailprogramm der
-- meldenden Person geöffnet. Wer am Handy kein Mailprogramm eingerichtet hat, kam so nicht weiter.
-- Jetzt landet die Meldung in dieser Tabelle; der Developer sieht sie im Profil unter dem Feedback.
--
-- Melden darf JEDER, auch ohne Konto (anon) - das verlangt der DSA. Deshalb nur insert für
-- anon/authenticated, und nur mit Status 'open'. Lesen, ändern und löschen nur der Developer.
-- Längengrenzen gegen Missbrauch des offenen Inserts.
--
-- Fehlt die Tabelle, öffnet das Formular wie früher eine E-Mail (legal-page-view.ts).

create table if not exists public.content_reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null check (char_length(kind) between 1 and 100),
  location text not null check (char_length(location) between 1 and 2000),
  reason text not null check (char_length(reason) between 1 and 5000),
  reporter_name text check (char_length(reporter_name) <= 200),
  reporter_email text check (char_length(reporter_email) <= 320),
  status text not null default 'open' check (status in ('open', 'done'))
);

alter table public.content_reports enable row level security;

grant insert on public.content_reports to anon, authenticated;
grant select, update, delete on public.content_reports to authenticated;

drop policy if exists "anyone can report content" on public.content_reports;
create policy "anyone can report content"
  on public.content_reports for insert
  to anon, authenticated
  with check (status = 'open');

drop policy if exists "developer can read reports" on public.content_reports;
create policy "developer can read reports"
  on public.content_reports for select
  to authenticated
  using (public.is_developer(auth.uid()));

drop policy if exists "developer can update reports" on public.content_reports;
create policy "developer can update reports"
  on public.content_reports for update
  to authenticated
  using (public.is_developer(auth.uid()))
  with check (public.is_developer(auth.uid()));

drop policy if exists "developer can delete reports" on public.content_reports;
create policy "developer can delete reports"
  on public.content_reports for delete
  to authenticated
  using (public.is_developer(auth.uid()));
