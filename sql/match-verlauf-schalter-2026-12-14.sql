-- Match-Verlauf in gesperrten Statistik-Jahren (Regelwerk vom 14.12.2026, R2)
--
-- Standard: In einem gesperrten Jahr sieht ein Mitglied im Match-Verlauf nur die Partien, bei
-- denen es selbst mitgespielt hat. Wer die Statistik-Sichtbarkeit verwalten darf (Owner oder
-- Recht "stats.visibility"), kann den Verlauf mit diesem Schalter für alle öffnen. Die Zahlen
-- (Ranglisten, Winrates) bleiben davon unberührt gesperrt.
--
-- Wie die übrigen Statistik-Sperren eine Sperre der Oberfläche: die Partien selbst bleiben für
-- Mitglieder lesbar.
--
-- Geschrieben wird über eine Funktion, weil das Update-Recht auf groups am Recht zum Umbenennen
-- hängt, nicht an "stats.visibility".
--
-- Idempotent, von Hand im Supabase-SQL-Editor ausführen. Fehlt das Skript, verschwindet der
-- Schalter in der App und der Verlauf bleibt in gesperrten Jahren auf eigene Partien beschränkt.

alter table public.groups
  add column if not exists locked_history_visible boolean not null default false;

create or replace function public.set_locked_history_visible(p_group_id uuid, p_visible boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not has_group_permission(p_group_id, 'stats.visibility') then
    raise exception 'Keine Berechtigung' using errcode = '42501';
  end if;
  update public.groups set locked_history_visible = p_visible where id = p_group_id;
end;
$$;

revoke all on function public.set_locked_history_visible(uuid, boolean) from public;
grant execute on function public.set_locked_history_visible(uuid, boolean) to authenticated;
