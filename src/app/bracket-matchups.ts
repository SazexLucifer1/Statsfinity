import { Match, MatchPlayer } from './models';
import { winnersOf } from './match-insights';
import { countsForPlayers } from './match-utils';

/**
 * „Bracket gegen Bracket“ (Wunsch eines Spielers, 21.12.2026): Wie schlägt sich ein Deck bzw. eine
 * Person gegen Decks der Stufen B1–B5?
 *
 * Gezählt wird **je Gegner** (Entscheidung des Users): In einer Partie ist jeder Gegner mit Bracket
 * ein Duell. Gewinne ich, ist es ein Sieg gegen sein Bracket, gewinnt er, eine Niederlage, gewinnt
 * ein Dritter oder endet die Partie unentschieden, zählt es nur als gespielt (grau im
 * Ergebnis-Streifen `ui/result-strip`). Teamkameraden und Mitsieger sind keine Gegner.
 *
 * Das Bracket ist das der Partie (`MatchPlayer.deckBracket`, beim Speichern festgehalten), nicht das
 * heutige des Decks - eine Umstufung verschiebt die Vergangenheit nicht.
 */

export const BRACKET_LEVELS = [1, 2, 3, 4, 5] as const;

export interface BracketDuel {
  self: MatchPlayer;
  opponent: MatchPlayer;
  /** Bracket des Gegners, immer gesetzt. */
  opponentBracket: number;
  won: boolean;
  lost: boolean;
}

export interface BracketRecord {
  bracket: number;
  games: number;
  wins: number;
  losses: number;
  /** Siege je Duell in Prozent, null ohne Duell. */
  winRate: number | null;
}

/** Alle Duelle der Spieler, für die `isSelf` zutrifft, gegen Gegner mit Bracket. */
export function bracketDuels(
  matches: readonly Match[],
  isSelf: (player: MatchPlayer, match: Match) => boolean = () => true,
): BracketDuel[] {
  const duels: BracketDuel[] = [];
  for (const m of matches) {
    if (!countsForPlayers(m) || m.players.length < 2) continue;
    const winners = new Set(winnersOf(m).map((p) => p.name));
    for (const self of m.players) {
      if (!isSelf(self, m)) continue;
      const won = winners.has(self.name);
      for (const opponent of m.players) {
        if (opponent === self || opponent.deckBracket == null) continue;
        if (self.team != null && self.team === opponent.team) continue;
        const lost = winners.has(opponent.name);
        // Beide gewonnen = Verbündete (z. B. gegen den Archenemy), kein Duell.
        if (won && lost) continue;
        duels.push({ self, opponent, opponentBracket: opponent.deckBracket, won, lost });
      }
    }
  }
  return duels;
}

function emptyRecord(bracket: number): BracketRecord {
  return { bracket, games: 0, wins: 0, losses: 0, winRate: null };
}

function finish(record: BracketRecord): BracketRecord {
  return { ...record, winRate: record.games > 0 ? (record.wins / record.games) * 100 : null };
}

/** Bilanz je Gegner-Bracket, immer fünf Einträge (B1–B5), auch ohne Duell. */
export function recordsByOpponentBracket(duels: readonly BracketDuel[]): BracketRecord[] {
  const records = BRACKET_LEVELS.map(emptyRecord);
  for (const d of duels) {
    const r = records[d.opponentBracket - 1];
    if (!r) continue;
    r.games++;
    if (d.won) r.wins++;
    if (d.lost) r.losses++;
  }
  return records.map(finish);
}

export interface BracketMatrixRow {
  /** Eigenes Bracket. */
  bracket: number;
  /** Je Gegner-Bracket B1–B5. */
  cells: BracketRecord[];
  games: number;
}

/** Eigenes Bracket × Gegner-Bracket, nur Zeilen mit mindestens einem Duell. */
export function bracketMatrix(duels: readonly BracketDuel[]): BracketMatrixRow[] {
  return BRACKET_LEVELS.map((bracket) => {
    const cells = recordsByOpponentBracket(duels.filter((d) => d.self.deckBracket === bracket));
    return { bracket, cells, games: cells.reduce((sum, c) => sum + c.games, 0) };
  }).filter((row) => row.games > 0);
}

export interface PlayerBracketRow {
  name: string;
  cells: BracketRecord[];
  games: number;
}

/** Je Spieler die Bilanz gegen B1–B5, meiste Duelle zuerst. */
export function playerBracketTable(duels: readonly BracketDuel[]): PlayerBracketRow[] {
  const byName = new Map<string, BracketDuel[]>();
  for (const d of duels) {
    const list = byName.get(d.self.name) ?? [];
    list.push(d);
    byName.set(d.self.name, list);
  }
  return [...byName]
    .map(([name, list]) => ({ name, cells: recordsByOpponentBracket(list), games: list.length }))
    .sort((a, b) => b.games - a.games || a.name.localeCompare(b.name));
}
