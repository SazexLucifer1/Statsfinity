import { Match } from './models';
import { countsForPlayers, isImportLossDuplicate } from './match-utils';
import { sortColors } from './color-combo-names';
import {
  OPPONENT_MIN_GAMES,
  didWin,
  eliminationStats,
  nemesis,
  opponentStats,
} from './match-insights';
import {
  QUIZ_MIN_PLAYER_GAMES,
  QUIZ_MIN_RECORDED,
  QuizHint,
  QuizMode,
  QuizQuestion,
  QuizQuestionDraft,
  QuizVars,
  hasElimination,
  inc,
  isLiveTracked,
  quizMatchesOfYear,
  ranked,
  recordedSince,
  shuffle,
} from './year-quiz';

/**
 * Jahresquiz als Spielshow (Wunsch des Users, 04.12.2026): die Buzzer-Runden "Wer bin ich" und
 * Artwork-Rätsel, die Jahres-Awards, Punkte und Pixelung. Reine Funktionen - Zustand und
 * Datenbank in year-quiz.service.ts, die Fernseher-Ansicht in year-quiz-screen/.
 */

// --- Runden ---

export type QuizBlock = 'mc' | QuizMode;

export function blockOf(q: Pick<QuizQuestion, 'mode'> | undefined): QuizBlock {
  return q?.mode ?? 'mc';
}

/** Ist Frage `index` die letzte ihrer Runde? Danach kommt der Zwischenstand. */
export function isBlockEnd(
  questions: readonly Pick<QuizQuestion, 'mode'>[],
  index: number,
): boolean {
  return (
    index + 1 >= questions.length || blockOf(questions[index + 1]) !== blockOf(questions[index])
  );
}

/** Fragen in Show-Reihenfolge: erst Multiple Choice, dann "Wer bin ich", dann Artwork. */
export function orderBlocks<T extends Pick<QuizQuestion, 'mode'>>(questions: readonly T[]): T[] {
  const rank: Record<QuizBlock, number> = { mc: 0, whoami: 1, artwork: 2 };
  return questions
    .map((q, i) => ({ q, i }))
    .sort((a, b) => rank[blockOf(a.q)] - rank[blockOf(b.q)] || a.i - b.i)
    .map((x) => x.q);
}

// --- Punkte ---

/** "Wer bin ich": richtig mit k sichtbaren Hinweisen → 3/2/1. */
export function whoamiPoints(hintsShown: number): number {
  return Math.max(1, 4 - Math.max(1, hintsShown));
}

/** Artwork-Rätsel: je früher (gröbere Pixel), desto mehr. */
export function artworkPoints(step: number): number {
  if (step < 3) return 3;
  if (step < 6) return 2;
  return 1;
}

// --- Pixelung (nur am Fernseher; Pult und Fernseher laufen auf demselben Laptop) ---

/** Zellen über die Breite je Stufe; nach der letzten Stufe ist das Bild scharf. */
export const ARTWORK_CELLS = [4, 6, 8, 11, 15, 20, 28, 40, 56] as const;
export const ARTWORK_STEP_MS = 5000;

/** Zeitmessung der offenen Artwork-Frage (year_quizzes.round), Zeiten in ms nach der Laptop-Uhr. */
export interface QuizRound {
  startedAt: number;
  /** Pausiert, seit jemand gebuzzert hat. */
  pausedAt?: number | null;
  /** Summe aller beendeten Pausen. */
  pausedMs?: number;
}

export function roundElapsed(round: QuizRound | null | undefined, now: number): number {
  if (!round?.startedAt) return 0;
  const end = round.pausedAt ?? now;
  return Math.max(0, end - round.startedAt - (round.pausedMs ?? 0));
}

/** Pixelstufe 0 … ARTWORK_CELLS.length (= scharf). */
export function artworkStep(round: QuizRound | null | undefined, now: number): number {
  return Math.min(ARTWORK_CELLS.length, Math.floor(roundElapsed(round, now) / ARTWORK_STEP_MS));
}

export function pauseRound(round: QuizRound, now: number): QuizRound {
  return round.pausedAt ? round : { ...round, pausedAt: now };
}

export function resumeRound(round: QuizRound, now: number): QuizRound {
  if (!round.pausedAt) return round;
  return {
    startedAt: round.startedAt,
    pausedAt: null,
    pausedMs: (round.pausedMs ?? 0) + Math.max(0, now - round.pausedAt),
  };
}

// --- Fragen der Buzzer-Runden ---

interface PersonYear {
  games: number;
  wins: number;
  commanders: Map<string, number>;
  decks: Set<string>;
  colors: Map<string, number>;
}

function peopleOfYear(
  personal: readonly Match[],
  colorsOf: ReadonlyMap<string, readonly string[]>,
): Map<string, PersonYear> {
  const out = new Map<string, PersonYear>();
  for (const m of personal) {
    for (const p of m.players) {
      const s = out.get(p.name) ?? {
        games: 0,
        wins: 0,
        commanders: new Map(),
        decks: new Set(),
        colors: new Map(),
      };
      s.games++;
      if (didWin(m, p.name)) s.wins++;
      if (p.commander) inc(s.commanders, p.commander);
      const deck = p.deckId ?? (p.commander ? `cmd:${p.commander}` : null);
      if (deck) s.decks.add(deck);
      const identity = p.deckId ? colorsOf.get(p.deckId) : undefined;
      if (identity) {
        for (const c of sortColors(identity.filter((x) => 'WUBRG'.includes(x)))) inc(s.colors, c);
      }
      out.set(p.name, s);
    }
  }
  return out;
}

/** Eindeutiger Erster einer Rangliste, sonst null (bei Gleichstand entfällt der Hinweis). */
function uniqueTop(list: [string, number][]): [string, number] | null {
  if (list.length === 0 || list[0][1] <= 0) return null;
  if (list[1] && list[1][1] === list[0][1]) return null;
  return list[0];
}

/**
 * Hinweise auf eine Person, von vage nach eindeutig: Partien, Lieblingsfarbe, Deckzahl,
 * Siegart bzw. Rauswürfe (nur mit QUIZ_MIN_RECORDED erfassten Partien), Nemesis, zum Schluss der
 * Lieblings-Commander. Nie die Winrate (die kommt erst bei der Siegerehrung).
 */
export function whoamiHints(
  name: string,
  allMatches: readonly Match[],
  year: number,
  colorsOf: ReadonlyMap<string, readonly string[]> = new Map(),
): QuizHint[] {
  const matches = quizMatchesOfYear(allMatches, year);
  const personal = matches.filter(countsForPlayers);
  const games = matches.filter((m) => !isImportLossDuplicate(m));
  const s = peopleOfYear(personal, colorsOf).get(name);
  if (!s) return [];
  const hints: QuizHint[] = [{ key: 'quiz.hint.games', vars: { n: s.games, year } }];
  const color = uniqueTop(ranked(s.colors));
  if (color) hints.push({ key: 'quiz.hint.topColor', vars: { colorKey: `pip.${color[0]}` } });
  if (s.decks.size >= 2) hints.push({ key: 'quiz.hint.deckCount', vars: { n: s.decks.size } });

  const hasCondition = (m: Match) => !!m.winCondition && m.winCondition !== 'other';
  const withCondition = games.filter(hasCondition);
  if (withCondition.length >= QUIZ_MIN_RECORDED) {
    const mine = new Map<string, number>();
    for (const m of withCondition) if (didWin(m, name)) inc(mine, m.winCondition!);
    const top = uniqueTop(ranked(mine));
    if (top && top[1] >= 2) {
      hints.push({
        key: 'quiz.hint.winCondition',
        vars: {
          conditionKey: `stats.winCondition.${top[0]}`,
          n: top[1],
          since: recordedSince(withCondition, () => true) ?? '',
        },
      });
    }
  }
  const elimGames = games.filter(hasElimination);
  if (elimGames.length >= QUIZ_MIN_RECORDED) {
    const kills = eliminationStats(elimGames).find((e) => e.name === name)?.kills ?? 0;
    if (kills >= 2) {
      hints.push({
        key: 'quiz.hint.kills',
        vars: { n: kills, since: recordedSince(elimGames, () => true) ?? '' },
      });
    }
  }
  const nem = nemesis(opponentStats(personal, name).filter((o) => o.games >= OPPONENT_MIN_GAMES));
  if (nem && nem.lostTo > 0) hints.push({ key: 'quiz.hint.nemesis', vars: { name: nem.name } });
  const commander = uniqueTop(ranked(s.commanders));
  const head = hints.slice(0, commander ? 4 : 5);
  if (commander) head.push({ key: 'quiz.hint.topCommander', vars: { commander: commander[0] } });
  return head;
}

/** "Wer bin ich"-Fragen: Personen mit genug Partien und mindestens drei Hinweisen, zufällig. */
export function generateWhoAmI(
  allMatches: readonly Match[],
  year: number,
  selected: readonly string[],
  count: number,
  random: () => number = Math.random,
  colorsOf: ReadonlyMap<string, readonly string[]> = new Map(),
  minPlayerGames = QUIZ_MIN_PLAYER_GAMES,
): QuizQuestionDraft[] {
  if (count <= 0) return [];
  const personal = quizMatchesOfYear(allMatches, year).filter(countsForPlayers);
  const people = peopleOfYear(personal, colorsOf);
  const out: QuizQuestionDraft[] = [];
  for (const name of shuffle(selected, random)) {
    if (out.length >= count) break;
    if ((people.get(name)?.games ?? 0) < minPlayerGames) continue;
    const hints = whoamiHints(name, allMatches, year, colorsOf);
    if (hints.length < 3) continue;
    out.push({
      kind: 'whoami',
      key: 'quiz.whoami.question',
      mode: 'whoami',
      player: name,
      options: [],
      correct: 0,
      secret: { answer: name, hints },
    });
  }
  return out;
}

/**
 * Artwork-Rätsel: Commander, die die ausgewählten Spieler im Jahr gespielt haben, jeder einmal.
 * Das Bild ist das im Deck eingestellte Artwork (Deck-ID des meistgespielten Decks), aufgelöst
 * beim Anlegen.
 */
export function generateArtworkRounds(
  allMatches: readonly Match[],
  year: number,
  selected: readonly string[],
  count: number,
  random: () => number = Math.random,
): QuizQuestionDraft[] {
  if (count <= 0) return [];
  const sel = new Set(selected);
  const decks = new Map<string, Map<string, number>>();
  const games = new Map<string, number>();
  for (const m of quizMatchesOfYear(allMatches, year).filter(countsForPlayers)) {
    for (const p of m.players) {
      if (!sel.has(p.name) || !p.commander) continue;
      inc(games, p.commander);
      if (p.deckId) {
        const by = decks.get(p.commander) ?? new Map<string, number>();
        inc(by, p.deckId);
        decks.set(p.commander, by);
      }
    }
  }
  return shuffle([...games.keys()], random)
    .slice(0, count)
    .map((commander) => {
      const deckId = ranked(decks.get(commander) ?? new Map())[0]?.[0];
      return {
        kind: 'artwork',
        key: 'quiz.artwork.question',
        mode: 'artwork' as const,
        options: [],
        correct: 0,
        secret: { answer: commander, card: commander, deckId },
      };
    });
}

// --- Jahres-Awards ---

/** Ein Award der Siegerehrung: aus der Statistik (mit Sieger) oder per geheimer Abstimmung. */
export interface QuizAward {
  type: 'stat' | 'vote';
  /** Übersetzungs-Schlüssel des Titels; eigene Abstimm-Kategorien haben stattdessen `text`. */
  key?: string;
  text?: string;
  /** Nur Statistik-Awards. */
  winner?: string;
  vars?: QuizVars;
}

export const AWARD_VOTE_PRESETS = [
  'salty',
  'trashTalk',
  'prettiestDeck',
  'kingmaker',
  'mulligan',
] as const;

/**
 * Statistik-Awards des Jahres für die Teilnehmer, nur mit eindeutigem Sieger und - wo ein
 * erfasster Wert drinsteckt - erst ab QUIZ_MIN_RECORDED Partien mit diesem Wert, dann mit `since`.
 * Bewusst ohne Winrate.
 */
export function statAwards(
  allMatches: readonly Match[],
  year: number,
  selected: readonly string[],
  minPlayerGames = QUIZ_MIN_PLAYER_GAMES,
): QuizAward[] {
  const matches = quizMatchesOfYear(allMatches, year);
  const personal = matches.filter(countsForPlayers);
  const games = matches.filter((m) => !isImportLossDuplicate(m));
  const people = peopleOfYear(personal, new Map());
  const sel = new Set(selected.filter((n) => (people.get(n)?.games ?? 0) >= minPlayerGames));
  const only = (m: Map<string, number>) => new Map([...m].filter(([n]) => sel.has(n)));
  const out: QuizAward[] = [];
  const add = (key: string, list: [string, number][], vars: (n: number) => QuizVars) => {
    const top = uniqueTop(list);
    if (top) out.push({ type: 'stat', key, winner: top[0], vars: vars(top[1]) });
  };

  add(
    'quiz.award.marathon',
    ranked(only(new Map([...people].map(([n, s]) => [n, s.games] as [string, number])))),
    (n) => ({ n }),
  );
  add(
    'quiz.award.deckCollector',
    ranked(only(new Map([...people].map(([n, s]) => [n, s.decks.size] as [string, number])))),
    (n) => ({ n }),
  );

  const elimGames = games.filter(hasElimination);
  if (elimGames.length >= QUIZ_MIN_RECORDED) {
    const since = recordedSince(elimGames, () => true) ?? '';
    add(
      'quiz.award.executioner',
      ranked(
        only(
          new Map(eliminationStats(elimGames).map((e) => [e.name, e.kills] as [string, number])),
        ),
      ),
      (n) => ({ n, since }),
    );
  }

  const turnGames = games.filter((m) => typeof m.winTurn === 'number' && m.winTurn > 0);
  if (turnGames.length >= QUIZ_MIN_RECORDED) {
    const since = recordedSince(turnGames, () => true) ?? '';
    const fastest = new Map<string, number>();
    for (const m of turnGames) {
      for (const p of m.players) {
        if (!sel.has(p.name) || !didWin(m, p.name)) continue;
        fastest.set(p.name, Math.min(fastest.get(p.name) ?? Infinity, m.winTurn!));
      }
    }
    // Niedrigster Zug gewinnt: als negative Zahl in die Rangliste
    const list = ranked(new Map([...fastest].map(([n, t]) => [n, 100 - t] as [string, number])));
    add('quiz.award.blitz', list, (v) => ({ turn: 100 - v, since }));
  }

  const tracked = games
    .filter((m) => isLiveTracked(m))
    .filter(countsForPlayers)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (tracked.length >= QUIZ_MIN_RECORDED) {
    const since = recordedSince(tracked, () => true) ?? '';
    const losing = new Map<string, number>();
    for (const name of sel) {
      let run = 0;
      let best = 0;
      for (const m of tracked) {
        if (!m.players.some((p) => p.name === name)) continue;
        run = didWin(m, name) ? 0 : run + 1;
        best = Math.max(best, run);
      }
      if (best >= 3) losing.set(name, best);
    }
    add('quiz.award.unlucky', ranked(losing), (n) => ({ n, since }));
  }
  return out;
}

/** Abstimm-Kategorien: gewählte Vorschläge und eigene Texte. */
export function voteAwards(presets: readonly string[], custom: readonly string[]): QuizAward[] {
  return [
    ...presets.map((k) => ({ type: 'vote' as const, key: `quiz.award.vote.${k}` })),
    ...custom
      .map((t) => t.trim())
      .filter((t) => t)
      .map((text) => ({ type: 'vote' as const, text })),
  ];
}

/** Sieger einer Abstimmung: die meisten Stimmen, bei Gleichstand alle Ersten. */
export function voteWinners(results: readonly { choice: string; votes: number }[]): string[] {
  const max = Math.max(0, ...results.map((r) => r.votes));
  if (max === 0) return [];
  return results
    .filter((r) => r.votes === max)
    .map((r) => r.choice)
    .sort((a, b) => a.localeCompare(b));
}
