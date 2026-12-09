-- Freunde: keine Gesamt-Winrate mehr, nur noch die Bilanz gegeneinander (09.12.2026).
-- Im Supabase-Dashboard unter "SQL Editor" ausführen - ERST NACH dem Merge des zugehörigen PRs
-- (die alte App-Fassung ruft die Funktion noch auf und blendet bei ihrem Fehlen die ganze
-- Freunde-Funktion aus). Idempotent.
--
-- friends_overall_stats() lieferte für jeden Freund Siege und Partien über ALLE seine Partien,
-- auch aus Gruppen, in denen man selbst gar nicht ist - darüber ließ sich die Winrate in fremden
-- Gruppen ablesen. Die App zeigt seitdem nur noch head_to_head() (gemeinsame Partien) und ruft
-- diese Funktion nicht mehr auf; sie wird deshalb entfernt, damit sie auch nicht mehr direkt
-- abgefragt werden kann.
--
-- Zurück zum alten Stand: die Funktion aus sql/import-niederlagen-zaehlen-2026-10-21.sql erneut
-- ausführen.

drop function if exists public.friends_overall_stats();

notify pgrst, 'reload schema';
