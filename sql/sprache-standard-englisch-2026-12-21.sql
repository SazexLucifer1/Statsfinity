-- Neue Konten starten auf Englisch (Wunsch des Users, 21.12.2026).
--
-- Bestehende Konten behalten ihre gespeicherte Sprache - geändert wird nur der Standardwert,
-- den ein neu angelegtes Profil bekommt. Die App schreibt beim Registrieren ohnehin die gerade
-- gezeigte Sprache ins neue Profil (I18nService.rememberForNewAccount()); dieses Skript sorgt
-- dafür, dass auch Profile ohne diesen Weg (z. B. Registrierung auf einem anderen Gerät oder
-- über einen alten Browser-Stand) nicht mehr mit Deutsch beginnen.
--
-- Von Hand im Supabase-SQL-Editor ausführen. Ohne das Skript funktioniert alles weiter.

alter table public.profiles alter column language set default 'en';
