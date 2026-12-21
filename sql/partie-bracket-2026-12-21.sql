-- Bracket je Partie festhalten (Wunsch des Users, 21.12.2026: Statistik „Bracket gegen Bracket“).
--
-- Bisher kannte eine Partie kein Bracket, nur das Deck hat eins (decks.bracket bzw. bracket_auto).
-- Würde die App immer das heutige Bracket nehmen, wanderten bei jeder Umstufung alle alten Partien
-- des Decks mit. Deshalb:
--
--   * match_players.deck_bracket - das Bracket des Decks, als die Partie gespeichert wurde
--     (selbst gewählt vor automatisch). Setzt ein Trigger aus der Datenbank, wie deck_version.
--   * Wechselt beim Bearbeiten einer Partie das Deck, gilt das Bracket des neuen Decks.
--   * Hatte das Deck beim Speichern noch kein Bracket (Besitzer hat es nie geöffnet), trägt ein
--     zweiter Trigger es nach, sobald das Deck eins bekommt - nur in Partien ohne Bracket.
--   * Einmalig: alle vorhandenen Partien bekommen das heutige Bracket ihres Decks.
--
-- Keine neue Policy: Die Spalte folgt den bestehenden Regeln von match_players. Fehlt dieses
-- Skript, zeigt die App die Auswertung einfach nicht (MtgService, partieBracketVerfuegbar).

alter table public.match_players
  add column if not exists deck_bracket smallint
  check (deck_bracket between 1 and 5);

comment on column public.match_players.deck_bracket is
  'Bracket des Decks (bracket, sonst bracket_auto) beim Speichern der Partie (Trigger); null = ohne Deck bzw. Deck ohne Bracket.';

-- SECURITY DEFINER wie bei deck_version: Wer ein fremdes privates Deck spielt, sieht dessen
-- decks-Zeile womöglich nicht. Gelesen wird nur die eine Zahl.
create or replace function public.match_players_deck_bracket_setzen()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.deck_id is distinct from old.deck_id then
    new.deck_bracket := null;
  end if;
  if new.deck_id is not null and new.deck_bracket is null then
    select coalesce(d.bracket, d.bracket_auto)::smallint into new.deck_bracket
    from public.decks d
    where d.id = new.deck_id;
  end if;
  return new;
end;
$$;

drop trigger if exists match_players_deck_bracket_setzen on public.match_players;
create trigger match_players_deck_bracket_setzen
  before insert or update of deck_id on public.match_players
  for each row execute function public.match_players_deck_bracket_setzen();

-- Deck bekommt (erstmals) ein Bracket: Partien ohne Bracket nachtragen. Partien mit Bracket bleiben,
-- sonst verschöbe eine spätere Umstufung die Vergangenheit doch wieder.
create or replace function public.decks_partie_bracket_nachtragen()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  stufe smallint := coalesce(new.bracket, new.bracket_auto)::smallint;
begin
  if stufe is not null then
    update public.match_players
    set deck_bracket = stufe
    where deck_id = new.id and deck_bracket is null;
  end if;
  return new;
end;
$$;

drop trigger if exists decks_partie_bracket_nachtragen on public.decks;
create trigger decks_partie_bracket_nachtragen
  after update of bracket, bracket_auto on public.decks
  for each row
  when (coalesce(new.bracket, new.bracket_auto) is not null
        and coalesce(old.bracket, old.bracket_auto) is null)
  execute function public.decks_partie_bracket_nachtragen();

-- Einmalig: vorhandene Partien mit dem heutigen Bracket ihres Decks.
update public.match_players mp
set deck_bracket = coalesce(d.bracket, d.bracket_auto)::smallint
from public.decks d
where d.id = mp.deck_id
  and mp.deck_bracket is null
  and coalesce(d.bracket, d.bracket_auto) is not null;
