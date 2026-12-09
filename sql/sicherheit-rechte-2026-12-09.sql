-- Sicherheits-Audit vom 09.12.2026: Korrekturen für die Datenbank.
-- Im Supabase-SQL-Editor ausführen. Gefahrlos mehrfach ausführbar.
--
-- 1. KRITISCH - jeder konnte sich selbst zum Developer machen.
--    Die UPDATE-Policy von public.profiles (liegt nur live in Supabase, siehe
--    roles-permissions-2026-09-01.sql) erlaubt dem Besitzer, seine Zeile zu ändern - und zwar
--    JEDE Spalte, also auch is_developer. Live geprüft mit einem Wegwerfkonto: ein einziger
--    PATCH auf /rest/v1/profiles mit {"is_developer": true} wurde angenommen (sofort
--    zurückgesetzt). Da die Registrierung offen ist und E-Mails nicht bestätigt werden müssen,
--    konnte das jeder Besucher. Developer dürfen fremde Kommentare löschen, Spieler aller
--    Gruppen ändern, Feedback beantworten, eigene Commander anderer ändern, gesperrte
--    Statistik-Jahre sehen und sind für alle Mitglieder ihrer Gruppen Alpha-Tester.
--
--    Spaltenrechte (revoke update (is_developer)) helfen hier NICHT: Solange die Rolle das
--    UPDATE-Recht auf die ganze Tabelle hat, ist ein Entzug je Spalte wirkungslos. Deshalb wie
--    bei is_alpha_tester (alpha-tester-2026-09-29.sql) ein Trigger: Wer nicht Developer ist,
--    kann den Wert weder beim Anlegen noch beim Ändern setzen. Ohne auth.uid() (SQL-Editor,
--    Service-Key, Registrierungs-Trigger) bleibt alles erlaubt - so setzt der Betreiber
--    Developer weiterhin von Hand.

create or replace function public.profiles_developer_schuetzen()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.is_developer(auth.uid()) then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.is_developer := false;
    new.is_alpha_tester := false;
  elsif new.is_developer is distinct from old.is_developer then
    new.is_developer := old.is_developer;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_developer_schuetzen on public.profiles;
create trigger profiles_developer_schuetzen
before insert or update on public.profiles
for each row execute function public.profiles_developer_schuetzen();

-- Prüfen, ob in der Zwischenzeit jemand diese Lücke genutzt hat - die Liste muss genau die
-- Konten enthalten, die bewusst Developer sind. Ein fremdes Konto hier: is_developer von Hand
-- auf false setzen und dessen Spuren prüfen (gelöschte Kommentare, geänderte Spieler).
select p.id, p.display_name, u.email, u.created_at
from public.profiles p
join auth.users u on u.id = p.id
where p.is_developer
order by u.created_at;


-- 2. HOCH - jeder (auch ohne Login) konnte den Spellbook-Neuaufbau auslösen.
--    refresh_spellbook_winning_combos() baut eine materialisierte Sicht über die großen
--    Spellbook-Tabellen neu. Entzogen war das Recht nur der Rolle "public" - Supabase vergibt
--    neuen Funktionen aber zusätzlich DIREKT Ausführrechte an anon und authenticated, die ein
--    "revoke ... from public" nicht trifft. Live geprüft: anonym aufrufbar (nur über GET in einer
--    Nur-Lese-Transaktion getestet, der Neuaufbau selbst lief nicht). In einer Schleife
--    aufgerufen, legt das die Datenbank des Free-Plans lahm.
revoke all on function public.refresh_spellbook_winning_combos() from public, anon, authenticated;
grant execute on function public.refresh_spellbook_winning_combos() to service_role;

-- Dieselbe Ursache bei Hilfsfunktionen, die laut ihrem Skript nur für eingeloggte gedacht sind:
-- anonym aufrufbar, liefern aber ohne Login nichts Verwertbares. Der Ordnung halber trotzdem zu.
revoke execute on function public.tournament_of_match(uuid) from anon;
revoke execute on function public.are_friends(uuid, uuid) from anon;


-- 3. MITTEL - drei öffentliche Buckets ohne Größen- und Typgrenze.
--    primer-images und custom-commander-images übernehmen den Dateityp, den der Browser meldet
--    (file.type) - wer die App umgeht, kann dort HTML, SVG oder beliebig große Dateien ablegen
--    und über die öffentliche Supabase-Adresse verteilen (Speicherplatz, Datenverkehr,
--    Phishing-Seiten unter fremdem Namen). Die App selbst lädt nur Bilder hoch; die Grenze
--    entspricht der der übrigen Buckets (security-fixes-2026-08-25.sql), aber ohne SVG.
update storage.buckets
set file_size_limit = 10485760, -- 10 MB
    allowed_mime_types = array[
      'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif'
    ]
where id in ('primer-images', 'custom-commander-images');

-- Scan-Proben speichert der Scanner immer als JPEG (scan-sample.service.ts).
update storage.buckets
set file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg']
where id = 'scan-samples';


-- 4. ZU PRÜFEN - match_players ist ohne Login vollständig lesbar.
--    Live geprüft: anonym kommen alle Zeilen (Spielernamen, Commander, Platzierung, Partie-ID)
--    aller Gruppen zurück, während matches, players und groups gesperrt sind. Die zuständige
--    Policy steht nicht im Repo. Gedacht war das offenbar anders: Für fremde Profile gibt es
--    eigens die Funktion public_player_matches(), die private Decks auslässt.
--    Diese Abfrage zeigt die Lese-Policies; eine mit "using (true)" oder für die Rolle
--    anon/public ist der Grund. Erst ansehen, dann gezielt ändern - die globalen Statistiken
--    laufen über SECURITY-DEFINER-Funktionen und brauchen keine offene Tabelle.
select policyname, roles, cmd, qual
from pg_policies
where schemaname = 'public' and tablename in ('match_players', 'deck_likes')
order by tablename, policyname;
