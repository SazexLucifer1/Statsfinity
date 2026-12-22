-- Einmalige Hinweise je Konto statt je Gerät (Wunsch des Users, 22.12.2026).
-- Im Supabase-Dashboard unter "SQL Editor" ausführen. Idempotent.
--
-- Bisher merkte sich jedes Gerät (und jede PR-Preview, die eine eigene Adresse und damit einen
-- eigenen localStorage hat) selbst, ob der Hinweis auf die neuen Rechtstexte bzw. auf das
-- Bracket-Update schon kam - am Handy gesehen, am PC noch einmal. profiles.seen_notices hält
-- jetzt die Kennungen der schon gezeigten Hinweise am Konto, z. B. {legal-2026-12-21}.
--
-- Keine neue Policy: notice_mark_seen() läuft mit den Rechten des Aufrufers (Update-Recht auf
-- die eigene Profilzeile). Sie hängt die Kennung an und sagt, ob sie neu war - so entscheidet
-- eine einzige Anfrage, ob der Hinweis gezeigt wird, auch wenn zwei Geräte gleichzeitig fragen.
--
-- Ohne dieses Skript gilt wie bisher der Merker auf dem Gerät.

alter table public.profiles
  add column if not exists seen_notices text[] not null default '{}';

create or replace function public.notice_mark_seen(p_notice text)
returns boolean
language sql
volatile
set search_path = public
as $$
  with neu as (
    update public.profiles
       set seen_notices = array_append(seen_notices, p_notice)
     where id = auth.uid()
       and not (p_notice = any (seen_notices))
    returning 1
  )
  select exists (select 1 from neu);
$$;

grant execute on function public.notice_mark_seen(text) to authenticated;
