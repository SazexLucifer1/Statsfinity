-- Statistik-Jahre je Gruppe (Wunsch des Users, 08.12.2026)
--
-- Ein Statistik-Jahr endet mit dem Jahresabschluss-Turnier (closed_at), Partien danach zählen zum
-- nächsten Jahr. Jedes Jahr ist für Mitglieder ohne das Recht "stats.visibility" gesperrt oder
-- freigegeben (released). Ohne jede Zeile für eine Gruppe gilt alles als freigegeben - Gruppen,
-- die das nicht nutzen, merken nichts.
--
-- Lesen: alle Mitglieder (die App braucht die Grenzen, um Partien einem Jahr zuzuordnen).
-- Schreiben: wer die Sichtbarkeits-Matrix verwalten darf (Owner oder Recht "stats.visibility").
-- Die Sperre ist wie die Sichtbarkeits-Matrix eine Sperre der Oberfläche: die Partien selbst
-- bleiben für Mitglieder lesbar (Match-Verlauf).
--
-- Idempotent, von Hand im Supabase-SQL-Editor ausführen.

create table if not exists public.group_stat_years (
  group_id uuid not null references public.groups(id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  released boolean not null default false,
  closed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (group_id, year)
);

alter table public.group_stat_years enable row level security;

drop policy if exists "group members can read stat years" on public.group_stat_years;
create policy "group members can read stat years"
on public.group_stat_years for select
to authenticated
using (is_group_member(group_id));

drop policy if exists "granted members can insert stat years" on public.group_stat_years;
create policy "granted members can insert stat years"
on public.group_stat_years for insert
to authenticated
with check (has_group_permission(group_id, 'stats.visibility'));

drop policy if exists "granted members can update stat years" on public.group_stat_years;
create policy "granted members can update stat years"
on public.group_stat_years for update
to authenticated
using (has_group_permission(group_id, 'stats.visibility'))
with check (has_group_permission(group_id, 'stats.visibility'));

drop policy if exists "granted members can delete stat years" on public.group_stat_years;
create policy "granted members can delete stat years"
on public.group_stat_years for delete
to authenticated
using (has_group_permission(group_id, 'stats.visibility'));
