-- Einladungscodes nur noch für Gruppenmitglieder lesbar (Sicherheitsprüfung vom 01.01.2027).
-- Im Supabase-SQL-Editor ausführen, am besten sofort. Bis der zugehörige PR live ist, meldet die
-- ältere App-Fassung beim Beitritt jeden Code als ungültig (sie liest ihn vorher direkt aus der
-- Tabelle) - alles andere läuft weiter. Gefahrlos mehrfach ausführbar.

-- 1. Nur Gruppenmitglieder dürfen Einladungen lesen.
--    RESTRICTIVE: gilt zusätzlich zu allen vorhandenen Policies (deren Namen stehen nur live in
--    Supabase, nicht im Repo) und kann sie nur einengen. Der Beitritt selbst läuft über
--    join_group_by_code() (SECURITY DEFINER) und braucht kein Leserecht.
alter table public.group_invites enable row level security;

drop policy if exists "Only group members can read invites" on public.group_invites;
create policy "Only group members can read invites"
on public.group_invites
as restrictive
for select
to public
using (public.is_group_member(group_id));

-- 2. Alle bisherigen Codes ungültig machen. Der nächste Klick auf „Einladen“
--    erzeugt einen neuen. Das Datum sorgt dafür, dass ein zweiter Lauf neue Codes stehen lässt.
delete from public.group_invites where created_at < '2027-01-02';

-- 3. Zum Nachsehen: alle Gruppenmitglieder. Steht hier jemand, den du nicht kennst?
select g.name as gruppe, p.display_name, u.email, gm.role, u.created_at as konto_seit
from public.group_members gm
join public.groups g on g.id = gm.group_id
join auth.users u on u.id = gm.user_id
left join public.profiles p on p.id = gm.user_id
order by g.name, u.created_at;
