import { Match } from './models';
import { countsForPlayers, isImportLossDuplicate, matchesFormat } from './match-utils';
import { didWin } from './match-insights';

/**
 * Statistik-Jahre einer Gruppe (Wunsch des Users, 08.12.2026): Ein Jahr der Statistik endet nicht
 * am 31.12., sondern mit dem Jahresabschluss-Turnier. Partien danach zählen schon zum nächsten
 * Jahr. Jedes Jahr ist gesperrt oder freigegeben (für Mitglieder ohne das Recht
 * "stats.visibility"), Meister ist, wer im zuletzt abgeschlossenen, freigegebenen Jahr ab
 * CHAMPION_MIN_GAMES Partien die beste Winrate hatte.
 *
 * Gespeichert in group_stat_years (sql/statistik-jahre-2026-12-08.sql), eine Zeile je Gruppe und
 * Jahr. Ohne jede Zeile gilt alles als freigegeben (wie vor der Einführung).
 */
export interface StatYear {
  year: number;
  released: boolean;
  /** Ende des Jahres (Abschluss-Turnier); ohne: der 31.12. um Mitternacht. */
  closedAt: string | null;
}

export type StatYears = ReadonlyMap<number, StatYear>;

/**
 * Jahreswertung und Meister zählen nur Commander-Partien, in allen Modi (Wunsch des Users,
 * 10.12.2026) - wie der Statistik-Tab mit Format "Commander" und "Alle Modi". Ein Modern-Spiel oder
 * ein Draft ohne Commander zählt dort nicht.
 */
export function countsForYearRanking(match: Pick<Match, 'mode' | 'format'>): boolean {
  return matchesFormat(match, 'Commander');
}

/** Ab so vielen Partien im Jahr kann man Meister werden (wie die Jahresrangliste im Quiz). */
export const CHAMPION_MIN_GAMES = 10;

/**
 * Statistik-Jahr einer Partie: das Kalenderjahr, außer sie liegt nach dem Abschluss ihres Jahres
 * (dann das nächste) oder vor dem Abschluss des Vorjahres, der erst im Januar war (dann das Vorjahr).
 */
export function statYearOf(date: string, years: StatYears): number {
  const t = new Date(date).getTime();
  const year = new Date(date).getFullYear();
  const closed = years.get(year)?.closedAt;
  if (closed && t >= new Date(closed).getTime()) return year + 1;
  const prevClosed = years.get(year - 1)?.closedAt;
  if (prevClosed && t < new Date(prevClosed).getTime()) return year - 1;
  return year;
}

/** Ist ein Jahr für normale Mitglieder freigegeben? Ohne jede Einstellung: ja. */
export function isYearReleased(year: number, years: StatYears): boolean {
  if (years.size === 0) return true;
  return years.get(year)?.released ?? false;
}

/** Alle Statistik-Jahre, in denen es Partien gibt, plus das laufende; neuestes zuerst. */
export function statYearsOf(
  matches: readonly Pick<Match, 'date'>[],
  years: StatYears,
  now = new Date(),
): number[] {
  const set = new Set<number>([statYearOf(now.toISOString(), years)]);
  for (const m of matches) set.add(statYearOf(m.date, years));
  return [...set].sort((a, b) => b - a);
}

/**
 * Jahr, dessen Meister gerade gilt: das neueste freigegebene Jahr, das vorbei ist (abgeschlossen
 * oder älter als das laufende Statistik-Jahr). null ohne.
 */
export function championYear(
  matches: readonly Pick<Match, 'date'>[],
  years: StatYears,
  now = new Date(),
): number | null {
  const current = statYearOf(now.toISOString(), years);
  for (const y of statYearsOf(matches, years, now)) {
    const over = y < current || !!years.get(y)?.closedAt;
    if (over && isYearReleased(y, years)) return y;
  }
  return null;
}

/** Bilanz einer Person in einem Jahr. */
export interface YearRecord {
  name: string;
  games: number;
  wins: number;
  winRate: number;
  /** Meistgespielter Commander der Person in diesem Jahr, null ohne. */
  topCommander: { name: string; games: number } | null;
}

/** Häufigster Eintrag einer Zählung, bei Gleichstand alphabetisch. */
function topOf(counts: Map<string, number>): { name: string; games: number } | null {
  const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return top ? { name: top[0], games: top[1] } : null;
}

/** Partien, die in die Statistik eines Jahres zählen. */
export function matchesOfStatYear(
  matches: readonly Match[],
  year: number,
  years: StatYears,
): Match[] {
  return matches.filter(
    (m) => m.countsInGeneralStats !== false && statYearOf(m.date, years) === year,
  );
}

/** Bilanz je Person (Import-Niederlagen zählen wie in der Rangliste), beste Winrate zuerst. */
export function yearRecords(matches: readonly Match[]): YearRecord[] {
  const games = new Map<string, number>();
  const wins = new Map<string, number>();
  const commanders = new Map<string, Map<string, number>>();
  for (const m of matches.filter(countsForPlayers)) {
    for (const p of m.players) {
      games.set(p.name, (games.get(p.name) ?? 0) + 1);
      if (didWin(m, p.name)) wins.set(p.name, (wins.get(p.name) ?? 0) + 1);
      if (p.commander) {
        const own = commanders.get(p.name) ?? new Map<string, number>();
        own.set(p.commander, (own.get(p.commander) ?? 0) + 1);
        commanders.set(p.name, own);
      }
    }
  }
  return [...games]
    .map(([name, n]) => {
      const w = wins.get(name) ?? 0;
      const top = topOf(commanders.get(name) ?? new Map());
      return { name, games: n, wins: w, winRate: (w / n) * 100, topCommander: top };
    })
    .sort((a, b) => b.winRate - a.winRate || b.games - a.games || a.name.localeCompare(b.name));
}

/** Meister eines Jahres: beste Winrate ab CHAMPION_MIN_GAMES Commander-Partien, null ohne. */
export function yearChampion(
  matches: readonly Match[],
  year: number,
  years: StatYears,
): YearRecord | null {
  return (
    yearRecords(matchesOfStatYear(matches, year, years).filter(countsForYearRanking)).find(
      (r) => r.games >= CHAMPION_MIN_GAMES,
    ) ?? null
  );
}

/** Kennzahlen eines Jahres für den Vergleich im Statistik-Tab. */
export interface YearSummary {
  games: number;
  players: number;
  decks: number;
  commanders: number;
  /** Ø Siegzug über Partien mit erfasstem Zug, null ohne. */
  avgWinTurn: number | null;
  topCommander: { name: string; games: number } | null;
  /** Alle gespielten Commander, meistgespielte zuerst (Collage der Siegerehrung). */
  commanderNames: string[];
}

export function yearSummary(matches: readonly Match[]): YearSummary {
  const players = new Set<string>();
  const decks = new Set<string>();
  const commanders = new Map<string, number>();
  for (const m of matches.filter(countsForPlayers)) {
    for (const p of m.players) {
      players.add(p.name);
      // wie "Decks & Commander" der Übersicht: eigene Decks einzeln, Precons je Commander
      const key =
        p.deckId && p.deckIsPrecon !== true
          ? `d:${p.deckId}`
          : p.commander
            ? `c:${p.commander}`
            : null;
      if (key) decks.add(key);
      if (p.commander) commanders.set(p.commander, (commanders.get(p.commander) ?? 0) + 1);
    }
  }
  const games = matches.filter((m) => !isImportLossDuplicate(m));
  const turns = games
    .map((m) => m.winTurn)
    .filter((n): n is number => typeof n === 'number' && n > 0);
  const sorted = [...commanders].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {
    games: games.length,
    players: players.size,
    decks: decks.size,
    commanders: commanders.size,
    avgWinTurn: turns.length ? turns.reduce((a, b) => a + b, 0) / turns.length : null,
    topCommander: topOf(commanders),
    commanderNames: sorted.map(([name]) => name),
  };
}

/** Ein Spieler im Jahresvergleich der Siegerehrung. */
export interface YearRevealEntry {
  name: string;
  /** Platz im neuen Jahr unter allen ab CHAMPION_MIN_GAMES Partien. */
  place: number;
  current: YearRecord;
  /** Bilanz im Vorjahr, null ohne Partien. */
  previous: YearRecord | null;
  /** Platz im Vorjahr, null ohne Wertung (unter CHAMPION_MIN_GAMES Partien). */
  previousPlace: number | null;
}

/**
 * Reihenfolge, in der die Siegerehrung die Spieler aufdeckt (Wunsch des Users, 08.12.2026): alle ab
 * CHAMPION_MIN_GAMES Partien im neuen Jahr, vom letzten Platz zum ersten - der letzte Eintrag ist
 * der neue Meister. Dieselbe Sortierung wie yearRecords(), damit Platz 1 auch die Krone trägt.
 */
export function yearRevealOrder(
  current: readonly YearRecord[],
  previous: readonly YearRecord[],
): YearRevealEntry[] {
  const ranked = current.filter((r) => r.games >= CHAMPION_MIN_GAMES);
  const prevRanked = previous.filter((r) => r.games >= CHAMPION_MIN_GAMES);
  return ranked
    .map((r, i) => {
      const prevIndex = prevRanked.findIndex((p) => p.name === r.name);
      return {
        name: r.name,
        place: i + 1,
        current: r,
        previous: previous.find((p) => p.name === r.name) ?? null,
        previousPlace: prevIndex >= 0 ? prevIndex + 1 : null,
      };
    })
    .reverse();
}
