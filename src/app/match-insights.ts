import { Match, MatchPlayer, WIN_CONDITIONS, WinCondition } from './models';
import { DRAW, countsForPlayers, isImportLossDuplicate, isPlayerWinner } from './match-utils';

/**
 * Auswertungen über Partien, die es vor dem Partie-Verlauf (sql/partie-verlauf-2026-10-04.sql)
 * nicht geben konnte oder die bisher fehlten: Zugreihenfolge, Spieldauer, Lieblingsgegner,
 * Form, je Deck die Gegnerdecks (deckOpponents) und die Performance-Auswertung (Partien, Siege,
 * Ø Platz, Ø Siegzug, Ø Dauer, Siegarten, Matchups, Deck-Versionen). Alles reine Funktionen über eine Match-Liste - die Komponente
 * match-insights reicht nur die schon gefilterten Partien des Statistik-Tabs herein.
 */

/**
 * Partien, die als eigene Partie zählen (ohne Verlierer-Datensätze des Imports) - für alles, was
 * Partien zählt oder Gegner in derselben Partie braucht.
 */
function countable(matches: readonly Match[]): Match[] {
  return matches.filter((m) => !isImportLossDuplicate(m));
}

/**
 * Datensätze, die für die Bilanz einer Person, eines Decks oder Commanders zählen - MIT den
 * Import-Niederlagen (siehe countsForPlayers()).
 */
function personal(matches: readonly Match[]): Match[] {
  return matches.filter(countsForPlayers);
}

export function winnersOf(match: Match): MatchPlayer[] {
  if (match.winner === DRAW) return [];
  return match.players.filter((p) =>
    isPlayerWinner(match.mode, match.winner, p.name, p.team, p.isArchenemy),
  );
}

export function didWin(match: Match, playerName: string): boolean {
  return winnersOf(match).some((p) => p.name === playerName);
}

// --- Zugreihenfolge ---

export interface SeatStat {
  /** Platz in der Zugreihenfolge, 1 = hat angefangen. */
  seat: number;
  games: number;
  wins: number;
  winRate: number;
}

/**
 * Winrate je Platz in der Zugreihenfolge. Ohne player über alle Spieler der Partien (jede Partie
 * zählt einmal je Platz), mit player nur seine Plätze. Partien ohne bekannte Reihenfolge fallen
 * heraus.
 */
export function turnOrderStats(matches: readonly Match[], player?: string | null): SeatStat[] {
  const bySeat = new Map<number, { games: number; wins: number }>();
  for (const match of countable(matches)) {
    const winners = new Set(winnersOf(match).map((p) => p.name));
    for (const p of match.players) {
      if (!p.turnOrder) continue;
      if (player && p.name !== player) continue;
      const entry = bySeat.get(p.turnOrder) ?? { games: 0, wins: 0 };
      entry.games++;
      if (winners.has(p.name)) entry.wins++;
      bySeat.set(p.turnOrder, entry);
    }
  }
  return [...bySeat.entries()]
    .sort(([a], [b]) => a - b)
    .map(([seat, { games, wins }]) => ({
      seat,
      games,
      wins,
      winRate: games ? (wins / games) * 100 : 0,
    }));
}

// --- Spieldauer ---

/** Kürzer ist ein Fehlstart, länger eine vergessene offene Partie - beides verzerrt jeden Schnitt. */
const MIN_DURATION_MIN = 3;
const MAX_DURATION_MIN = 8 * 60;

export function durationMinutes(match: Pick<Match, 'date' | 'startedAt'>): number | null {
  if (!match.startedAt) return null;
  const minutes = (new Date(match.date).getTime() - new Date(match.startedAt).getTime()) / 60_000;
  if (!Number.isFinite(minutes) || minutes < MIN_DURATION_MIN || minutes > MAX_DURATION_MIN)
    return null;
  return Math.round(minutes);
}

export interface DurationGroup {
  label: string;
  games: number;
  avgMinutes: number;
}

export interface DurationStats {
  games: number;
  avgMinutes: number;
  longest: { match: Match; minutes: number };
  shortest: { match: Match; minutes: number };
  byPlayerCount: DurationGroup[];
  /** Partien je Längen-Stufe (DURATION_BUCKETS), für das Säulendiagramm „Partien nach Dauer“. */
  byLength: number[];
}

/** Obergrenzen der Längen-Stufen in Minuten; die letzte Stufe ist alles darüber. */
export const DURATION_BUCKETS = [60, 90, 120, 180] as const;

/** Bezeichnung eines Decks in einer Partie: Deckname, sonst Commander, sonst null. */
export function deckLabel(p: MatchPlayer): string | null {
  return p.deckName ?? p.commander ?? null;
}

function deckKey(p: MatchPlayer): string | null {
  return p.deckId ?? (p.commander ? `cmd:${p.commander}` : null);
}

export function durationStats(
  matches: readonly Match[],
  player?: string | null,
): DurationStats | null {
  const timed = countable(matches)
    .filter((m) => !player || m.players.some((p) => p.name === player))
    .map((match) => ({ match, minutes: durationMinutes(match) }))
    .filter((e): e is { match: Match; minutes: number } => e.minutes !== null);
  if (timed.length === 0) return null;

  const counts = new Map<number, { total: number; games: number }>();
  for (const { match, minutes } of timed) {
    const n = match.players.length;
    const c = counts.get(n) ?? { total: 0, games: 0 };
    c.total += minutes;
    c.games++;
    counts.set(n, c);
  }

  const sorted = [...timed].sort((a, b) => a.minutes - b.minutes);
  const byLength = new Array<number>(DURATION_BUCKETS.length + 1).fill(0);
  for (const { minutes } of timed) {
    const i = DURATION_BUCKETS.findIndex((max) => minutes < max);
    byLength[i === -1 ? DURATION_BUCKETS.length : i]++;
  }
  return {
    byLength,
    games: timed.length,
    avgMinutes: Math.round(timed.reduce((s, e) => s + e.minutes, 0) / timed.length),
    shortest: sorted[0],
    longest: sorted[sorted.length - 1],
    byPlayerCount: [...counts.entries()]
      .sort(([a], [b]) => a - b)
      .map(([n, c]) => ({
        label: String(n),
        games: c.games,
        avgMinutes: Math.round(c.total / c.games),
      })),
  };
}

// --- Zugdauer aus der Zug-Uhr des Trackers (matches.turn_log, Wunsch des Users 14.12.2026) ---

export interface TurnTimePlayer {
  name: string;
  turns: number;
  avgSeconds: number;
  longestSeconds: number;
}

export interface TurnTimeStats {
  /** Partien mit Zug-Uhr. */
  games: number;
  turns: number;
  avgSeconds: number;
  /** Längster einzelner Zug mit Spieler und Datum der Partie. */
  longest: { name: string; seconds: number; date: string };
  /** Je Spieler, langsamster Schnitt zuerst. */
  players: TurnTimePlayer[];
}

/**
 * Wer braucht im Schnitt am längsten, wer hatte den längsten Zug - nur über Partien mit Zug-Uhr.
 * Mit player nur dessen Züge. Der letzte Zug einer Partie zählt mit (in ihm endete sie). Bei
 * Two-Headed Giant steht im Protokoll das Team - der gemeinsame Zug zählt für beide Spieler (Wunsch
 * des Users, 22.12.2026), im Gesamtschnitt aber nur einmal.
 */
export function turnTimeStats(matches: readonly Match[], player?: string | null): TurnTimeStats | null {
  const per = new Map<string, { turns: number; total: number; longest: number }>();
  let longest: TurnTimeStats['longest'] | null = null;
  let games = 0;
  let turns = 0;
  let total = 0;
  for (const m of countable(matches)) {
    const log = m.turnLog;
    if (!log?.turns?.length) continue;
    let counted = false;
    for (const [unit, seconds] of log.turns) {
      const key = log.units[unit];
      if (!key || !(seconds > 0)) continue;
      const team =
        m.mode === 'Two-Headed Giant' ? m.players.filter((p) => p.team === key).map((p) => p.name) : [];
      const names = team.length > 0 ? team : [key];
      if (player && !names.includes(player)) continue;
      counted = true;
      turns++;
      total += seconds;
      for (const name of player ? [player] : names) {
        const e = per.get(name) ?? { turns: 0, total: 0, longest: 0 };
        e.turns++;
        e.total += seconds;
        e.longest = Math.max(e.longest, seconds);
        per.set(name, e);
      }
      if (!longest || seconds > longest.seconds) {
        longest = { name: names.join(' & '), seconds, date: m.date };
      }
    }
    if (counted) games++;
  }
  if (!longest) return null;
  const players = [...per.entries()]
    .map(([name, e]) => ({
      name,
      turns: e.turns,
      avgSeconds: Math.round(e.total / e.turns),
      longestSeconds: e.longest,
    }))
    .sort((a, b) => b.avgSeconds - a.avgSeconds || a.name.localeCompare(b.name));
  return { games, turns, avgSeconds: Math.round(total / turns), longest, players };
}

// --- Gegner: Lieblingsgegner ("Nemesis") und Lieblingsopfer ---

export interface OpponentStat {
  name: string;
  /** Partien, in denen beide am Tisch saßen. */
  games: number;
  /** Partien, die der Gegner gewonnen hat. */
  lostTo: number;
  /** Partien, die der Spieler gewonnen hat. */
  beat: number;
}

/**
 * Bilanz eines Spielers gegen jeden, mit dem er am Tisch saß. Teamkollegen (2HG) und Verbündete
 * gegen den Archenemy sind keine Gegner und fallen heraus.
 */
export function opponentStats(matches: readonly Match[], player: string): OpponentStat[] {
  const stats = new Map<string, OpponentStat>();
  for (const match of countable(matches)) {
    const me = match.players.find((p) => p.name === player);
    if (!me) continue;
    const winners = new Set(winnersOf(match).map((p) => p.name));
    const iWon = winners.has(player);
    for (const other of match.players) {
      if (other.name === player || isAlly(match, me, other)) continue;
      const entry = stats.get(other.name) ?? { name: other.name, games: 0, lostTo: 0, beat: 0 };
      entry.games++;
      if (iWon) entry.beat++;
      else if (winners.has(other.name)) entry.lostTo++;
      stats.set(other.name, entry);
    }
  }
  return [...stats.values()].sort((a, b) => b.games - a.games);
}

function isAlly(match: Match, a: MatchPlayer, b: MatchPlayer): boolean {
  if (match.mode === 'Two-Headed Giant') return !!a.team && a.team === b.team;
  if (match.mode === 'Archenemy') return !a.isArchenemy && !b.isArchenemy;
  return false;
}

/** Ab so vielen gemeinsamen Partien ist eine Bilanz mehr als Zufall. */
export const OPPONENT_MIN_GAMES = 3;

/**
 * Angstgegner: wer öfter gegen den Spieler gewinnt als umgekehrt, mit dem größten Unterschied je
 * gemeinsamer Partie. null, wenn es niemanden gibt. Über den Unterschied statt über die bloße Zahl
 * der Siege, damit nie dieselbe Person auch Lieblingsgegner ist (Wunsch des Users, 22.12.2026).
 */
export function nemesis(stats: readonly OpponentStat[]): OpponentStat | null {
  return pickByLead(stats, (s) => s.lostTo - s.beat);
}

/** Lieblingsgegner: gegen wen der Spieler öfter gewinnt als umgekehrt, sonst wie nemesis(). */
export function favoriteVictim(stats: readonly OpponentStat[]): OpponentStat | null {
  return pickByLead(stats, (s) => s.beat - s.lostTo);
}

function pickByLead(
  stats: readonly OpponentStat[],
  lead: (s: OpponentStat) => number,
): OpponentStat | null {
  return (
    stats
      .filter((s) => s.games >= OPPONENT_MIN_GAMES && lead(s) > 0)
      .sort((a, b) => lead(b) / b.games - lead(a) / a.games || lead(b) - lead(a))[0] ?? null
  );
}

// --- Form ---

export type FormResult = 'W' | 'L' | 'D';

/** Die letzten Ergebnisse eines Spielers, neueste zuerst. */
export function recentForm(
  matches: readonly Match[],
  player: string,
  count = 10,
): { match: Match; result: FormResult }[] {
  return personal(matches)
    .filter((m) => m.players.some((p) => p.name === player))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, count)
    .map((match) => ({
      match,
      result: match.winner === DRAW ? 'D' : didWin(match, player) ? 'W' : 'L',
    }));
}

export interface MonthStat {
  /** "2026-09" */
  month: string;
  games: number;
  wins: number;
  winRate: number;
}

/** Monat einer Partie in Ortszeit ("2026-09") - das gespeicherte Datum ist UTC. */
function monthOf(date: string): string {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Winrate je Monat, die letzten `months` Monate mit Partien, älteste zuerst. */
export function monthlyWinRate(
  matches: readonly Match[],
  player: string,
  months = 12,
): MonthStat[] {
  const byMonth = new Map<string, { games: number; wins: number }>();
  for (const match of personal(matches)) {
    if (!match.players.some((p) => p.name === player)) continue;
    const month = monthOf(match.date);
    const entry = byMonth.get(month) ?? { games: 0, wins: 0 };
    entry.games++;
    if (didWin(match, player)) entry.wins++;
    byMonth.set(month, entry);
  }
  return [...byMonth.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-months)
    .map(([month, { games, wins }]) => ({ month, games, wins, winRate: (wins / games) * 100 }));
}

export interface MonthGames {
  /** "2026-09" */
  month: string;
  /** Partien des Spielers in diesem Monat. */
  games: number;
  /** Alle Partien in diesem Monat - so viele hätte er mitspielen können. */
  total: number;
}

/**
 * Gespielte Partien je Monat neben allen Partien der Gruppe im selben Monat, die letzten `months`
 * Monate mit Partien, älteste zuerst. Ein Monat, in dem die Gruppe gespielt hat, der Spieler aber
 * nicht, steht mit 0 drin - genau das soll man hier sehen.
 */
export function monthlyGames(matches: readonly Match[], player: string, months = 12): MonthGames[] {
  const byMonth = new Map<string, { games: number; total: number }>();
  for (const match of personal(matches)) {
    const month = monthOf(match.date);
    const entry = byMonth.get(month) ?? { games: 0, total: 0 };
    // Partien der Gruppe ohne Import-Verlierer-Datensätze, die Partien des Spielers mit.
    if (!isImportLossDuplicate(match)) entry.total++;
    if (match.players.some((p) => p.name === player)) entry.games++;
    byMonth.set(month, entry);
  }
  return [...byMonth.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-months)
    // Import-Niederlagen zählen für den Spieler, die Partie selbst steht über den Sieg-Datensatz
    // eines anderen da - fehlt der in der übergebenen Liste, wären es mehr gespielte als alle.
    .map(([month, { games, total }]) => ({ month, games, total: Math.max(total, games) }));
}

// --- Jahresrückblick ---

export interface YearReview {
  year: number;
  player: string;
  games: number;
  wins: number;
  winRate: number;
  topDeck: { label: string; games: number; wins: number } | null;
  bestDeck: { label: string; games: number; winRate: number } | null;
  nemesis: OpponentStat | null;
  victim: OpponentStat | null;
  longestMinutes: number | null;
  totalMinutes: number;
  bestStreak: number;
  firstSeatWinRate: number | null;
}

/**
 * Kennzahlen eines Spielers für ein Jahr, oder null ohne Partien in diesem Jahr. yearOf ordnet eine
 * Partie ihrem Jahr zu - in der App das Statistik-Jahr ihrer Gruppe (statYearOf()).
 */
export function yearReview(
  matches: readonly Match[],
  player: string,
  year: number,
  yearOf: (match: Match) => number = (m) => new Date(m.date).getFullYear(),
): YearReview | null {
  const own = personal(matches)
    .filter((m) => yearOf(m) === year && m.players.some((p) => p.name === player))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (own.length === 0) return null;

  const wins = own.filter((m) => didWin(m, player)).length;
  const decks = new Map<string, { label: string; games: number; wins: number }>();
  let streak = 0;
  let bestStreak = 0;
  let totalMinutes = 0;
  let longest: number | null = null;
  for (const m of own) {
    const me = m.players.find((p) => p.name === player)!;
    const key = deckKey(me);
    const label = deckLabel(me);
    const won = didWin(m, player);
    if (key && label) {
      const d = decks.get(key) ?? { label, games: 0, wins: 0 };
      d.games++;
      if (won) d.wins++;
      decks.set(key, d);
    }
    streak = won ? streak + 1 : 0;
    bestStreak = Math.max(bestStreak, streak);
    const minutes = durationMinutes(m);
    if (minutes !== null) {
      totalMinutes += minutes;
      longest = Math.max(longest ?? 0, minutes);
    }
  }
  const deckList = [...decks.values()];
  const topDeck = [...deckList].sort((a, b) => b.games - a.games)[0] ?? null;
  const best = deckList
    .filter((d) => d.games >= 3)
    .map((d) => ({ label: d.label, games: d.games, winRate: (d.wins / d.games) * 100 }))
    .sort((a, b) => b.winRate - a.winRate || b.games - a.games)[0];
  const opponents = opponentStats(own, player);
  const seats = turnOrderStats(own, player);
  const first = seats.find((s) => s.seat === 1);

  return {
    year,
    player,
    games: own.length,
    wins,
    winRate: (wins / own.length) * 100,
    topDeck,
    bestDeck: best ?? null,
    nemesis: nemesis(opponents),
    victim: favoriteVictim(opponents),
    longestMinutes: longest,
    totalMinutes,
    bestStreak,
    firstSeatWinRate: first && first.games >= 3 ? first.winRate : null,
  };
}

// --- Freunde gruppenübergreifend (Statistik-Tab, Ansicht "Freunde") ---

/** Partien einer Person aus allen Gruppen, mit ihrem Namen in der jeweiligen Partie. */
export interface PersonMatches {
  userId: string;
  /** Profilname - unter diesem Namen erscheint die Person in der zusammengeführten Liste. */
  name: string;
  entries: readonly { match: Match; selfName: string }[];
}

/** Eine meiner Partien mit den Konten der Mitspieler (MtgService.loadMyMatches()). */
export interface AccountMatch {
  match: Match;
  /** Konto-ID -> Name, unter dem dieses Konto in der Partie gespielt hat. */
  accounts: Readonly<Record<string, string>>;
}

/** Die Partien aus loadMyMatches(), an denen ein Konto teilnahm, im Zuschnitt von PersonMatches. */
export function accountEntries(
  rows: readonly AccountMatch[],
  userId: string,
): { match: Match; selfName: string }[] {
  return rows
    .filter((r) => !!r.accounts[userId])
    .map((r) => ({ match: r.match, selfName: r.accounts[userId] }));
}

/**
 * Führt die Partien mehrerer Personen zu einer Liste zusammen. Dieselbe Partie kommt dabei
 * mehrfach herein (einmal je beteiligtem Freund) und zählt nur einmal. Weil dieselbe Person in
 * jeder Gruppe anders heißen kann ("Fabi", "Fabian"), wird sie in jeder Partie auf ihren
 * Profilnamen umbenannt - samt Sieger. Freundesspiele (ohne Gruppe) tragen statt des Namens die
 * Konto-ID und werden darüber zugeordnet. Alle anderen Mitspieler behalten ihren Namen.
 */
export function mergePeopleMatches(
  people: readonly PersonMatches[],
  friendGames: readonly Match[] = [],
): Match[] {
  const byId = new Map<string, Match>();
  const renames = new Map<string, Map<string, string>>();
  const rename = (match: Match, from: string, to: string) => {
    if (!byId.has(match.id)) byId.set(match.id, match);
    const map = renames.get(match.id) ?? new Map<string, string>();
    map.set(from, to);
    renames.set(match.id, map);
  };
  for (const person of people) {
    for (const { match, selfName } of person.entries) rename(match, selfName, person.name);
  }
  const nameByUser = new Map(people.map((p) => [p.userId, p.name]));
  for (const match of friendGames) {
    if (!byId.has(match.id)) byId.set(match.id, match);
    for (const p of match.players) {
      const name = p.userId ? nameByUser.get(p.userId) : undefined;
      if (name) rename(match, p.name, name);
    }
  }
  return [...byId.values()]
    .map((match) => {
      const map = renames.get(match.id);
      if (!map) return match;
      return {
        ...match,
        winner: map.get(match.winner) ?? match.winner,
        players: match.players.map((p) => ({
          ...p,
          name: map.get(p.name) ?? p.name,
          ...(p.eliminatedBy ? { eliminatedBy: map.get(p.eliminatedBy) ?? p.eliminatedBy } : {}),
        })),
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

export interface PersonRecord {
  name: string;
  games: number;
  wins: number;
  winRate: number;
}

/** Bilanz je Person über die Partien, in denen sie mitgespielt hat. */
export function peopleRecords(matches: readonly Match[], names: readonly string[]): PersonRecord[] {
  return names.map((name) => {
    let games = 0;
    let wins = 0;
    for (const m of personal(matches)) {
      if (m.countsInGeneralStats === false) continue;
      if (!m.players.some((p) => p.name === name)) continue;
      games++;
      if (didWin(m, name)) wins++;
    }
    return { name, games, wins, winRate: games ? (wins / games) * 100 : 0 };
  });
}

/** Gemeinsame Partien zweier Personen und wer davon wie oft gewonnen hat. */
export function headToHeadRecord(
  matches: readonly Match[],
  a: string,
  b: string,
): { games: number; aWins: number; bWins: number } {
  let games = 0;
  let aWins = 0;
  let bWins = 0;
  for (const m of countable(matches)) {
    const names = m.players.map((p) => p.name);
    if (!names.includes(a) || !names.includes(b)) continue;
    games++;
    if (didWin(m, a)) aWins++;
    if (didWin(m, b)) bWins++;
  }
  return { games, aWins, bWins };
}

export interface CommanderRecord {
  commander: string;
  games: number;
  wins: number;
}

/** Commander einer Person, meistgespielte zuerst. */
export function commanderRecords(matches: readonly Match[], name: string): CommanderRecord[] {
  const map = new Map<string, CommanderRecord>();
  for (const m of personal(matches)) {
    const p = m.players.find((x) => x.name === name);
    if (!p?.commander) continue;
    const label = p.partnerCommander ? `${p.commander} + ${p.partnerCommander}` : p.commander;
    const entry = map.get(label) ?? { commander: label, games: 0, wins: 0 };
    entry.games++;
    if (didWin(m, name)) entry.wins++;
    map.set(label, entry);
  }
  return [...map.values()].sort((a, b) => b.games - a.games || b.wins - a.wins);
}

// --- Ein Deck gegen andere (Deck-Ansicht) ---

export interface DeckOpponent {
  /** Deckname oder - ohne verknüpftes Deck - der Commander. */
  label: string;
  commander: string | null;
  /** Verknüpftes Deck, null bei reinem Commander-Eintrag. */
  deckId: string | null;
  /** Besitzer des Decks (Konto bzw. accountloser Spieler) - nicht, wer es geliehen gespielt hat. */
  ownerUserId: string | null;
  ownerPlayerId: string | null;
  games: number;
  /** Dieses Deck hat gewonnen. */
  wins: number;
  /** Das Gegnerdeck hat gewonnen. */
  losses: number;
}

/**
 * Gegen welche Decks ein Deck gespielt hat und wie es dabei lief - aus Sicht dieses Decks. Ein
 * Sieg eines Dritten zählt als Partie, aber weder als Sieg noch als Niederlage gegen den Gegner.
 * Teamkollegen und Verbündete gegen den Archenemy sind keine Gegner.
 */
export function deckOpponents(matches: readonly Match[], deckId: string): DeckOpponent[] {
  const map = new Map<string, DeckOpponent>();
  for (const m of countable(matches)) {
    const self = m.players.find((p) => p.deckId === deckId);
    if (!self) continue;
    const selfWon = didWin(m, self.name);
    for (const other of m.players) {
      if (other === self || isAlly(m, self, other)) continue;
      const label = deckLabel(other);
      if (!label) continue;
      // Je Deck, nicht je Name: zwei gleichnamige Decks verschiedener Besitzer sind zwei Gegner.
      const key = other.deckId ?? label;
      const entry = map.get(key) ?? {
        label,
        commander: other.commander ?? null,
        deckId: other.deckId ?? null,
        ownerUserId: other.deckOwnerId ?? null,
        ownerPlayerId: other.deckOwnerPlayerId ?? null,
        games: 0,
        wins: 0,
        losses: 0,
      };
      entry.games++;
      if (selfWon) entry.wins++;
      else if (didWin(m, other.name)) entry.losses++;
      map.set(key, entry);
    }
  }
  return [...map.values()].sort((a, b) => b.games - a.games || b.wins - a.wins);
}

// --- Rauswürfe: wer wen aus der Partie geworfen hat (match_players.eliminated_by) ---

export interface EliminationCount {
  name: string;
  count: number;
}

export interface EliminationStat {
  name: string;
  /** Wie oft dieser Spieler jemand anderen rausgeworfen hat. */
  kills: number;
  /** Wie oft er rausgeflogen ist - durch jemand anderen oder selbst. */
  deaths: number;
  /** Davon ohne fremde Hilfe (eigener Name in eliminated_by). */
  selfDeaths: number;
  /** Wen er wie oft rausgeworfen hat, häufigster zuerst. */
  victims: EliminationCount[];
  /** Von wem er wie oft rausgeworfen wurde, häufigster zuerst. */
  killers: EliminationCount[];
}

function countsDesc(map: Map<string, number>): EliminationCount[] {
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * Rauswürfe je Spieler, nach Zahl der Rauswürfe sortiert. Grundlage ist allein
 * MatchPlayer.eliminatedBy - Partien ohne diese Angabe (ältere, Nicht-Commander, 2HG) zählen nicht.
 * Ein eigener Name dort heißt "niemand / selbst": zählt als rausgeflogen, aber für niemanden als
 * Rauswurf.
 */
export function eliminationStats(matches: readonly Match[]): EliminationStat[] {
  const stats = new Map<
    string,
    {
      kills: number;
      deaths: number;
      selfDeaths: number;
      victims: Map<string, number>;
      killers: Map<string, number>;
    }
  >();
  const entry = (name: string) => {
    let e = stats.get(name);
    if (!e) {
      e = { kills: 0, deaths: 0, selfDeaths: 0, victims: new Map(), killers: new Map() };
      stats.set(name, e);
    }
    return e;
  };
  for (const match of countable(matches)) {
    for (const p of match.players) {
      const by = p.eliminatedBy;
      if (!by) continue;
      const victim = entry(p.name);
      victim.deaths++;
      if (by === p.name) {
        victim.selfDeaths++;
        continue;
      }
      victim.killers.set(by, (victim.killers.get(by) ?? 0) + 1);
      const killer = entry(by);
      killer.kills++;
      killer.victims.set(p.name, (killer.victims.get(p.name) ?? 0) + 1);
    }
  }
  return [...stats.entries()]
    .map(([name, e]) => ({
      name,
      kills: e.kills,
      deaths: e.deaths,
      selfDeaths: e.selfDeaths,
      victims: countsDesc(e.victims),
      killers: countsDesc(e.killers),
    }))
    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name));
}

// --- Performance: Spieler, Deck, Version (ohne Schätzung) ---
//
// Grundsatz: Jeder Schnitt rechnet nur über die Partien, in denen der Wert wirklich erfasst ist,
// und nennt deren Zahl mit. Eine Partie ohne Zug ist kein Zug 0, eine ohne Platz kein letzter
// Platz. Ursachen behauptet keine dieser Funktionen - sie zählen nur.

/** Wählt in einer Partie den Spieler, um dessen Ergebnis es geht - oder undefined, wenn keiner. */
export type SelfPicker = (match: Match) => MatchPlayer | undefined;

export const pickPlayer =
  (name: string): SelfPicker =>
  (m) =>
    m.players.find((p) => p.name === name);

export const pickDeck =
  (deckId: string): SelfPicker =>
  (m) =>
    m.players.find((p) => p.deckId === deckId);

/** Schnitt einer Liste, null bei keiner Zahl (keine Division durch null). */
export function average(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/** Siegquote in Prozent, null bei 0 Partien. */
export function winRateOf(wins: number, games: number): number | null {
  return games > 0 ? (wins / games) * 100 : null;
}

/**
 * Platz eines Spielers: eingetragen (match_players.placement), sonst nur im 1-gegen-1 ohne Teams,
 * wo er eindeutig aus dem Sieger folgt. In größeren Runden ohne Eintrag: null - der Sieger allein
 * mit Platz 1 und alle anderen ohne würden jeden Schnitt schönrechnen.
 */
export function placementOf(match: Match, self: MatchPlayer): number | null {
  if (self.placement && self.placement >= 1) return self.placement;
  const solo = !match.players.some((p) => p.team || p.isArchenemy);
  if (match.players.length === 2 && solo && match.winner !== DRAW) {
    return didWin(match, self.name) ? 1 : 2;
  }
  return null;
}

export interface PerformanceSummary {
  games: number;
  wins: number;
  /** Prozent, null bei 0 Partien. */
  winRate: number | null;
  avgPlacement: number | null;
  /** Partien mit bekanntem Platz - Grundlage von avgPlacement. */
  placementGames: number;
  /** Ø Zug der GEWONNENEN Partien mit eingetragenem Zug. */
  avgWinTurn: number | null;
  winTurnGames: number;
  avgMinutes: number | null;
  durationGames: number;
  /** Datum der ersten Partie mit diesem Wert ("erfasst seit") - null ohne Werte. */
  placementSince: string | null;
  winTurnSince: string | null;
  durationSince: string | null;
}

/** Frühestes Datum (ISO) einer Liste, null wenn leer. */
function earliest(dates: readonly string[]): string | null {
  return dates.length ? dates.reduce((a, b) => (b < a ? b : a)) : null;
}

/** Partien, Siege, Siegquote, Ø Platz, Ø Siegzug und Ø Dauer aus Sicht von pick. */
export function performanceSummary(
  matches: readonly Match[],
  pick: SelfPicker,
): PerformanceSummary {
  let games = 0;
  let wins = 0;
  const placements: number[] = [];
  const winTurns: number[] = [];
  const minutes: number[] = [];
  const since = { placement: [] as string[], winTurn: [] as string[], duration: [] as string[] };
  for (const m of personal(matches)) {
    const self = pick(m);
    if (!self) continue;
    games++;
    const won = didWin(m, self.name);
    if (won) {
      wins++;
      if (m.winTurn) {
        winTurns.push(m.winTurn);
        since.winTurn.push(m.date);
      }
    }
    const place = placementOf(m, self);
    if (place !== null) {
      placements.push(place);
      since.placement.push(m.date);
    }
    const duration = durationMinutes(m);
    if (duration !== null) {
      minutes.push(duration);
      since.duration.push(m.date);
    }
  }
  return {
    games,
    wins,
    winRate: winRateOf(wins, games),
    avgPlacement: average(placements),
    placementGames: placements.length,
    avgWinTurn: average(winTurns),
    winTurnGames: winTurns.length,
    avgMinutes: average(minutes),
    durationGames: minutes.length,
    placementSince: earliest(since.placement),
    winTurnSince: earliest(since.winTurn),
    durationSince: earliest(since.duration),
  };
}

/**
 * Was rechnerisch auf jeden entfällt, in Prozent: je Partie eine Chance durch die Zahl der Seiten
 * (vier Spieler = 25 %, zwei Teams oder Archenemy gegen den Rest = 50 %), gemittelt über die
 * Partien des Spielers - ohne Spieler über alle Plätze der Runden. Vergleichswert zur Winrate
 * (Wunsch des Users, 22.12.2026). Datensätze mit nur einem Spieler (Excel-Importe) sagen nicht,
 * wie viele am Tisch saßen, und fehlen hier. null ohne solche Partien.
 */
export function expectedWinRate(matches: readonly Match[], player?: string | null): number | null {
  const chances: number[] = [];
  for (const m of countable(matches)) {
    if (m.players.length < 2) continue;
    const sides =
      m.mode === 'Archenemy'
        ? 2
        : m.mode === 'Two-Headed Giant'
          ? new Set(m.players.map((p) => p.team ?? p.name)).size
          : m.players.length;
    const seats = player ? m.players.filter((p) => p.name === player).length : m.players.length;
    for (let i = 0; i < seats; i++) chances.push(100 / sides);
  }
  return average(chances);
}

export interface OverallSummary {
  games: number;
  /** Partien mit Sieger (ohne Unentschieden). */
  decided: number;
  /** Ø Zug, in dem die Partien endeten - nur Partien mit eingetragenem Zug. */
  avgTurn: number | null;
  turnGames: number;
  avgMinutes: number | null;
  durationGames: number;
  turnSince: string | null;
  durationSince: string | null;
}

/** Überblick über alle Partien ohne bestimmten Spieler (eine Siegquote der Gruppe wäre sinnlos). */
export function overallSummary(matches: readonly Match[]): OverallSummary {
  const all = countable(matches);
  const turns = all.map((m) => m.winTurn).filter((t): t is number => !!t);
  const minutes = all.map(durationMinutes).filter((d): d is number => d !== null);
  return {
    games: all.length,
    decided: all.filter((m) => m.winner !== DRAW).length,
    avgTurn: average(turns),
    turnGames: turns.length,
    avgMinutes: average(minutes),
    durationGames: minutes.length,
    turnSince: earliest(all.filter((m) => !!m.winTurn).map((m) => m.date)),
    durationSince: earliest(all.filter((m) => durationMinutes(m) !== null).map((m) => m.date)),
  };
}

export interface DeckPerformance {
  key: string;
  /** Deckname oder - ohne verknüpftes Deck - der Commander. */
  label: string;
  deckId: string | null;
  commander: string | null;
  summary: PerformanceSummary;
}

/**
 * Performance je Deck (bzw. je Commander, wenn kein Deck verknüpft ist), meistgespielte zuerst.
 * Mit player nur seine Decks.
 */
export function deckPerformance(
  matches: readonly Match[],
  player?: string | null,
): DeckPerformance[] {
  const meta = new Map<
    string,
    { label: string; deckId: string | null; commander: string | null }
  >();
  for (const m of personal(matches)) {
    for (const p of m.players) {
      if (player && p.name !== player) continue;
      const key = deckKey(p);
      const label = deckLabel(p);
      if (!key || !label || meta.has(key)) continue;
      meta.set(key, { label, deckId: p.deckId ?? null, commander: p.commander ?? null });
    }
  }
  return [...meta.entries()]
    .map(([key, info]) => ({
      key,
      ...info,
      summary: performanceSummary(matches, (m) =>
        m.players.find((p) => deckKey(p) === key && (!player || p.name === player)),
      ),
    }))
    .sort(
      (a, b) =>
        b.summary.games - a.summary.games ||
        b.summary.wins - a.summary.wins ||
        a.label.localeCompare(b.label),
    );
}

/** Ohne Eintrag zählt ein Sieg unter "Anderes" (Wunsch des Users, 21.10.2026). */
export type WinConditionKey = WinCondition;

export interface WinConditionCount {
  condition: WinConditionKey;
  count: number;
}

/**
 * Wie gewonnen wurde: mit pick nur die Siege dieses Spielers/Decks, ohne pick alle Partien mit
 * Sieger. Ohne Eintrag zählt die Partie unter "Anderes" - geraten wird nichts. Mit mehreren
 * Siegarten zählt sie bei jeder (die Summe kann also über der Zahl der Siege liegen). Immer alle
 * Siegarten in fester Reihenfolge, auch mit 0.
 */
export function winConditionStats(
  matches: readonly Match[],
  pick?: SelfPicker,
): WinConditionCount[] {
  const counts = new Map<WinConditionKey, number>(
    WIN_CONDITIONS.map((c) => [c, 0]),
  );
  for (const m of countable(matches)) {
    if (m.winner === DRAW) continue;
    if (pick) {
      const self = pick(m);
      if (!self || !didWin(m, self.name)) continue;
    }
    // Mehrfachauswahl: eine Partie zählt bei jeder gewählten Siegart einmal.
    const chosen = (m.winConditions ?? (m.winCondition ? [m.winCondition] : [])).filter((c) =>
      WIN_CONDITIONS.includes(c),
    );
    for (const key of chosen.length > 0 ? new Set(chosen) : ['other' as const]) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts.entries()].map(([condition, count]) => ({ condition, count }));
}

export interface Matchup {
  /** Commander des Gegners (Partner mit "+"), sonst sein Deckname. */
  label: string;
  commander: string | null;
  games: number;
  /** Eigene Siege in diesen Partien. */
  wins: number;
  /** Partien, die genau dieser Gegner gewonnen hat. */
  losses: number;
  winRate: number | null;
  /** Deck, mit dem dieser Commander am häufigsten gegen einen gespielt wurde - für den Link. */
  deckId: string | null;
}

/**
 * Bilanz gegen gegnerische Commander (bzw. Decks ohne Commander) aus Sicht von pick. Ein Sieg
 * eines Dritten ist eine Partie, aber weder Sieg noch Niederlage gegen diesen Gegner. Nur die
 * gezählten Ergebnisse - wer wen "kontert", sagt das nicht.
 */
export function commanderMatchups(matches: readonly Match[], pick: SelfPicker): Matchup[] {
  const map = new Map<string, Omit<Matchup, 'deckId'>>();
  const deckCounts = new Map<string, Map<string, number>>();
  for (const m of countable(matches)) {
    const self = pick(m);
    if (!self) continue;
    const selfWon = didWin(m, self.name);
    const seen = new Set<string>();
    for (const other of m.players) {
      if (other === self || isAlly(m, self, other)) continue;
      const label = other.commander
        ? other.partnerCommander
          ? `${other.commander} + ${other.partnerCommander}`
          : other.commander
        : (other.deckName ?? null);
      // Zwei Gegner mit demselben Commander in einer Partie sind trotzdem nur eine Partie.
      if (!label || seen.has(label)) continue;
      seen.add(label);
      if (other.deckId) {
        const counts = deckCounts.get(label) ?? new Map<string, number>();
        counts.set(other.deckId, (counts.get(other.deckId) ?? 0) + 1);
        deckCounts.set(label, counts);
      }
      const entry = map.get(label) ?? {
        label,
        commander: other.commander ?? null,
        games: 0,
        wins: 0,
        losses: 0,
        winRate: null,
      };
      entry.games++;
      if (selfWon) entry.wins++;
      else if (didWin(m, other.name)) entry.losses++;
      map.set(label, entry);
    }
  }
  return [...map.values()]
    .map((e) => ({ ...e, winRate: winRateOf(e.wins, e.games), deckId: mostFrequent(deckCounts.get(e.label)) }))
    .sort((a, b) => b.games - a.games || b.wins - a.wins || a.label.localeCompare(b.label));
}

function mostFrequent(counts: Map<string, number> | undefined): string | null {
  let best: string | null = null;
  let bestCount = 0;
  for (const [key, count] of counts ?? []) {
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  }
  return best;
}

export interface OpponentDeck {
  /** Deck-ID, sonst "cmd:<Commander>" für Partien ohne verknüpftes Deck. */
  key: string;
  deckId: string | null;
  label: string;
  commander: string | null;
  games: number;
  /** Partien mit diesem Deck, die player gewann. */
  beat: number;
  /** Partien, die der Gegner mit diesem Deck gewann. */
  lostTo: number;
}

/**
 * Mit welchen Decks die Gegner gegen player gespielt haben, je Gegner meistgespielte zuerst -
 * damit man aus der Gegnerliste direkt in ihre Decks springen kann (Wunsch des Users, 17.12.2026).
 */
export function opponentDecks(
  matches: readonly Match[],
  player: string,
): Map<string, OpponentDeck[]> {
  const byOpponent = new Map<string, Map<string, OpponentDeck>>();
  for (const match of countable(matches)) {
    const me = match.players.find((p) => p.name === player);
    if (!me) continue;
    const winners = new Set(winnersOf(match).map((p) => p.name));
    for (const other of match.players) {
      if (other.name === player || isAlly(match, me, other)) continue;
      const key = deckKey(other);
      const label = deckLabel(other);
      if (!key || !label) continue;
      const decks = byOpponent.get(other.name) ?? new Map<string, OpponentDeck>();
      const entry = decks.get(key) ?? {
        key,
        deckId: other.deckId ?? null,
        label,
        commander: other.commander ?? null,
        games: 0,
        beat: 0,
        lostTo: 0,
      };
      entry.games++;
      if (winners.has(player)) entry.beat++;
      else if (winners.has(other.name)) entry.lostTo++;
      decks.set(key, entry);
      byOpponent.set(other.name, decks);
    }
  }
  return new Map(
    [...byOpponent.entries()].map(([name, decks]) => [
      name,
      [...decks.values()].sort((a, b) => b.games - a.games || a.label.localeCompare(b.label)),
    ]),
  );
}

export interface DeckVersionStat {
  /** null = Partien von vor der Versionierung (ohne gespeicherte Version). */
  version: number | null;
  summary: PerformanceSummary;
}

/** Performance je Deck-Version, neueste zuerst, Partien ohne Version am Ende. */
export function deckVersionStats(matches: readonly Match[], deckId: string): DeckVersionStat[] {
  const versions = new Set<number | null>();
  for (const m of personal(matches)) {
    const self = m.players.find((p) => p.deckId === deckId);
    if (self) versions.add(self.deckVersion ?? null);
  }
  return [...versions]
    .sort((a, b) => (a === null ? 1 : b === null ? -1 : b - a))
    .map((version) => ({
      version,
      summary: performanceSummary(matches, (m) =>
        m.players.find((p) => p.deckId === deckId && (p.deckVersion ?? null) === version),
      ),
    }));
}

export interface VersionComparison {
  newer: DeckVersionStat;
  older: DeckVersionStat;
  /** Vergleich der aufgezeichneten Siegquoten - keine Aussage über die Ursache. */
  direction: 'higher' | 'lower' | 'equal';
}

/** Die beiden neuesten Versionen mit Partien im Vergleich, oder null. */
export function compareLatestVersions(stats: readonly DeckVersionStat[]): VersionComparison | null {
  const versioned = stats.filter((s) => s.version !== null && s.summary.games > 0);
  if (versioned.length < 2) return null;
  const [newer, older] = versioned;
  const a = newer.summary.winRate ?? 0;
  const b = older.summary.winRate ?? 0;
  return { newer, older, direction: a > b ? 'higher' : a < b ? 'lower' : 'equal' };
}
