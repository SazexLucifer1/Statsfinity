import { GameMode, Match } from './models';
import { StatYears, isYearReleased, statYearOf } from './stat-years';

/**
 * Wer darf welche Partie in welcher Statistik sehen? Das Regelwerk vom 14.12.2026
 * (docs/statistik-konsolidierung-2026-12.md, Abschnitt 4), an EINER Stelle, damit Profil,
 * Deckliste, Deck-Ansicht, Verlauf und Statistik-Tab nicht mehr jeweils eigene Fassungen haben.
 *
 * - R1: Eigene Partien sind immer offen.
 * - R2/R3: Zahlen über andere Personen und über die Gruppe nur aus freigegebenen Jahren und Modi.
 * - R4: Gemeinsame Partien zählen als eigene (Verlauf, "Du gegen X") - aber nie in eine
 *   Winrate des anderen.
 * - R5: Verwalter (Recht stats.visibility) und Developer sehen gesperrte Jahre. Gesperrte Modi
 *   gelten auch für sie - das ist der Spoiler-Schutz, den man sich selbst setzen kann.
 *
 * Reine Funktionen, die Daten je Gruppe liefert StatsAccessService.
 */
export interface GroupAccess {
  statYears: StatYears;
  /** Gesperrte Jahre trotzdem sehen (Verwalter, Developer). */
  canSeeLocked: boolean;
  /** Für mein Konto gesperrte Modi (player_stat_visibility). */
  hiddenModes: ReadonlySet<GameMode>;
  /** Admin-Schalter: Match-Verlauf auch in gesperrten Jahren für alle (groups.locked_history_visible). */
  historyOpen: boolean;
  /** Mein Spielername in dieser Gruppe; null = ich spiele dort nicht. */
  myName: string | null;
}

/** Keine Einschränkung - Freundesspiele (ohne Gruppe) und unbekannte Gruppen ohne Einstellungen. */
export const OPEN_ACCESS: GroupAccess = {
  statYears: new Map(),
  canSeeLocked: true,
  hiddenModes: new Set(),
  historyOpen: true,
  myName: null,
};

/** Habe ich in dieser Partie mitgespielt? (R1/R4) */
export function isMyMatch(m: Pick<Match, 'players'>, a: GroupAccess): boolean {
  return !!a.myName && m.players.some((p) => p.name === a.myName);
}

/** Ist das Statistik-Jahr der Partie freigegeben - oder darf ich gesperrte Jahre sehen? */
export function isYearOpen(m: Pick<Match, 'date'>, a: GroupAccess): boolean {
  return a.canSeeLocked || isYearReleased(statYearOf(m.date, a.statYears), a.statYears);
}

/** Ist der Modus der Partie für mich nicht gesperrt? */
export function isModeOpen(m: Pick<Match, 'mode'>, a: GroupAccess): boolean {
  return !a.hiddenModes.has(m.mode);
}

/**
 * R2/R3: Zählt die Partie in Zahlen über ANDERE Personen oder die Gruppe? Bewusst ohne die
 * Ausnahme für eigene Partien - aus gemeinsamen Partien entsteht keine Winrate des anderen (R4).
 */
export function countsForOthers(m: Pick<Match, 'date' | 'mode'>, a: GroupAccess): boolean {
  return isYearOpen(m, a) && isModeOpen(m, a);
}

/**
 * R2 für den Match-Verlauf: eigene Partien immer, sonst nur aus freigegebenen Modi und - wenn der
 * Admin den Verlauf nicht geöffnet hat - aus freigegebenen Jahren.
 */
export function showInHistory(
  m: Pick<Match, 'date' | 'mode' | 'players'>,
  a: GroupAccess,
): boolean {
  if (isMyMatch(m, a)) return true;
  return isModeOpen(m, a) && (a.historyOpen || isYearOpen(m, a));
}

/** Ist die Partie für normale Mitglieder gesperrt (für die Markierung "nur für dich sichtbar", R5)? */
export function isLockedForMembers(m: Pick<Match, 'date'>, a: GroupAccess): boolean {
  return !isYearReleased(statYearOf(m.date, a.statYears), a.statYears);
}
