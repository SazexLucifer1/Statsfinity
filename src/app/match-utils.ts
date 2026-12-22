import { DeckFormat, GameMode, LIVE_TRACKING_START_DATE, Match } from './models';

/** Platzhalter-Gewinner bei Archenemy: "die anderen Spieler" (alle außer dem Archenemy) haben gewonnen. */
export const ARCHENEMY_OTHERS = '__OTHERS__';

/** Platzhalter-Gewinner bei Unentschieden. */
export const DRAW = '__DRAW__';

/**
 * Platzhalter-Gewinner der früheren Excel-Importe: dort steht je Verlierer ein eigener Datensatz
 * mit diesem "Gewinner". Solche Datensätze sind keine eigenen Partien.
 */
export const IMPORT_LOSS_PLACEHOLDER = 'Unbekannt (Import)';
export const IMPORT_ARCHENEMY_LOSS_PLACEHOLDER = 'Archenemy (Import)';

/**
 * true = Verlierer-Datensatz eines Excel-Imports. Für das ZÄHLEN VON PARTIEN keine eigene Partie
 * (die Partie steht schon über den Datensatz des Siegers da) - für die Bilanz einer Person aber
 * sehr wohl, siehe countsForPlayers().
 */
export function isImportLossDuplicate(match: Pick<Match, 'winner'>): boolean {
  return match.winner === IMPORT_LOSS_PLACEHOLDER || match.winner === IMPORT_ARCHENEMY_LOSS_PLACEHOLDER;
}

/**
 * true = zählt für die Bilanz der Spieler darin (Person, Deck, Commander). Der Excel-Import hat
 * jede Partie in Datensätze mit je EINEM Spieler zerlegt: einen für den Sieger, einen je Verlierer.
 * Ein Verlierer-Datensatz ist damit die einzige Spur dieser Niederlage - ohne ihn stünde jeder
 * Import-Spieler nur mit seinen Siegen da (geprüft 21.10.2026: Winraten von 60-80 % statt 20-35 %).
 * Nur wo Partien gezählt werden ("Spiele gesamt", Siegarten der Gruppe), bleibt er draußen.
 * Ein Verlierer-Datensatz mit mehreren Spielern wäre ein echtes Duplikat und zählt nicht.
 */
export function countsForPlayers(match: Pick<Match, 'winner' | 'players'>): boolean {
  return !isImportLossDuplicate(match) || match.players.length === 1;
}

/**
 * Zählt eine Partie überhaupt? Alles vor dem Start des Live-Trackings und jeder Datensatz des alten
 * Excel-Imports wird überall ignoriert (Wunsch des Users, 22.12.2026) - die Zeilen bleiben in der
 * Datenbank. Import-Datensätze tragen teils den 31.12. ihres Jahres, das Datum allein reicht also
 * nicht: Sie haben immer genau einen Spieler, eine echte Partie immer mindestens zwei.
 * Erwartet die rohe matches-Zeile mit eingebetteten match_players. Dieselbe Regel steht in SQL
 * (ist_live_partie(), sql/statistik-ohne-importe-2026-12-22.sql) - wer sie ändert, ändert beide.
 */
export function countsAsLive(row: {
  played_at: string;
  winner_name: string | null;
  match_players?: readonly unknown[] | null;
}): boolean {
  return (
    new Date(row.played_at) >= LIVE_TRACKING_START_DATE &&
    row.winner_name !== IMPORT_LOSS_PLACEHOLDER &&
    row.winner_name !== IMPORT_ARCHENEMY_LOSS_PLACEHOLDER &&
    row.match_players?.length !== 1
  );
}

/**
 * Ermittelt, ob ein Spieler ein Match gewonnen hat - modusabhängig (Two-Headed Giant zählt über
 * das Team, Archenemy über den Archenemy-Status). Bewusst als reine Funktion mit primitiven
 * Parametern statt an das Match/MatchPlayer-Modell gebunden, damit sie auch für Abfragen nutzbar
 * ist, die nicht über MtgService.history() laufen (z.B. gruppenübergreifende Deck-Statistiken).
 */
export function isPlayerWinner(
  mode: GameMode,
  winner: string,
  playerName: string,
  playerTeam: string | undefined,
  playerIsArchenemy: boolean | undefined
): boolean {
  if (mode === 'Two-Headed Giant') {
    return playerTeam !== undefined && playerTeam === winner;
  }

  if (mode === 'Archenemy') {
    if (winner === ARCHENEMY_OTHERS) {
      return !playerIsArchenemy;
    }
    return playerName === winner;
  }

  return playerName === winner;
}

/**
 * Baut das lesbare Anzeige-Label aus Kategorie (GameMode) + Format zusammen, z.B. "Cube · Modern"
 * oder einfach "Modern" bei Kategorie 'Normal' (die nicht extra angezeigt wird, da sie nur "kein
 * Sondermodus" bedeutet). Spezialevent hat nie ein Format, kommt also immer alleine.
 */
export function gameModeLabel(mode: GameMode, format: DeckFormat | null): string {
  if (mode === 'Spezialevent') return mode;
  if (mode === 'Normal') return format ?? mode;
  return format ? `${mode} · ${format}` : mode;
}

/**
 * Baut aus den Mitgliedern eines Teams einen lesbaren Anzeigenamen ("Anna & Ben") statt des rohen,
 * austauschbaren Team-Bezeichners ("Team 1") - für Stellen, an denen ein Team NACH dem laufenden
 * Spiel angezeigt wird (z.B. Sieger-Auswahl im Verlauf), wo die live-only ingameUnits-Computed aus
 * game-session.service.ts nicht zur Verfügung steht.
 */
export function teamMemberLabel(players: { name: string; team?: string }[], team: string): string {
  return players.filter((p) => p.team === team).map((p) => p.name).join(' & ');
}

/**
 * Wandelt eine rohe Supabase-Zeile aus der "matches"-Query (mit verschachtelten Relationen) in
 * unser Match-Format um - aus mtg.service.ts extrahiert (dort ursprünglich private Methode), damit
 * MtgService.loadMatchesForGroups() (gruppenübergreifende Auswertungen im Stats-Tab) dieselbe
 * Umwandlung nutzen kann wie loadHistory(), ohne sie zu duplizieren.
 */
export function mapMatchRow(row: any): Match {
  const match: Match = {
    id: row.id,
    // null = Freundesspiel ohne Gruppe, undefined = Abfrage kennt die Spalte nicht (stats-access.ts).
    ...(row.group_id !== undefined ? { groupId: row.group_id } : {}),
    date: row.played_at,
    mode: row.game_mode,
    format: row.game_format ?? null,
    winner: row.winner_name,
    tournamentMatchId: row.tournament_match_id ?? undefined,
    tournamentGameNumber: row.tournament_game_number ?? undefined,
    countsInGeneralStats: row.counts_in_general_stats ?? true,
    startedAt: row.started_at ?? undefined,
    winCondition: row.win_conditions?.[0] ?? row.win_condition ?? undefined,
    // Mehrfachauswahl (seit 14.12.2026); ältere Partien haben nur die eine Siegart.
    winConditions: row.win_conditions?.length
      ? row.win_conditions
      : row.win_condition
        ? [row.win_condition]
        : undefined,
    winTurn: row.win_turn ?? undefined,
    turnLog: row.turn_log ?? undefined,
    note: row.note ?? undefined,
    players: (row.match_players ?? []).map((mp: any) => ({
      name: mp.player_name ?? mp.players?.display_name ?? '',
      commander: mp.commander_name ?? undefined,
      partnerCommander: mp.partner_commander_name ?? undefined,
      team: mp.team ?? undefined,
      isArchenemy: mp.is_archenemy ?? undefined,
      deckId: mp.deck_id ?? undefined,
      deckName: mp.decks?.name ?? undefined,
      deckOwnerId: mp.decks?.user_id ?? undefined,
      deckOwnerPlayerId: mp.decks?.player_id ?? undefined,
      deckIsPrecon: mp.decks?.is_precon ?? undefined,
      placement: mp.placement ?? undefined,
      turnOrder: mp.turn_order ?? undefined,
      eliminatedBy: mp.eliminated_by ?? undefined,
      deckVersion: mp.deck_version ?? undefined,
      deckBracket: mp.deck_bracket ?? undefined,
    })),
  };

  if (row.cubes) {
    match.cube = {
      id: row.cubes.id,
      name: row.cubes.name,
      isCommander: row.cubes.is_commander,
    };
  }

  if (row.draft_set_id) {
    match.draftSet = {
      id: row.draft_set_id,
      code: row.draft_set_code ?? undefined,
      name: row.draft_set_name,
      releasedAt: row.draft_set_released_at ?? undefined,
    };
  }

  return match;
}
