-- Zug-Uhr im Live-Tracker (Wunsch des Users, 14.12.2026): wie eine Schachuhr, je Zug die Dauer.
-- Im Supabase-Dashboard unter "SQL Editor" ausführen; idempotent. Keine neue Policy - die Spalte
-- folgt den bestehenden Rechten auf matches.
--
-- Format (TurnLog in models.ts): {"v":1,"units":["Anna","Ben"],"turns":[[0,95],[1,140],…],"paused":300}
-- turns = [Index in units, Sekunden] in Spielreihenfolge, paused = Pausen in Sekunden (started_at ist
-- beim Speichern schon um sie verschoben, die Dauer der Partie zählt also ohne Pausen).
-- Klein genug für MATCH_HISTORY_SELECT (anders als life_log): ~8 Byte je Zug.
--
-- Fehlt diese Migration, speichert die App die Partie ohne Zugzeiten (MtgService, zugUhrVerfuegbar).

alter table public.matches add column if not exists turn_log jsonb;

comment on column public.matches.turn_log is
  'Zug-Uhr aus dem Tracker: {v, units, turns: [[unit, sekunden]], paused}; null = ohne Zug-Uhr gespielt.';
