import { LIVE_TRACKING_START_DATE, Match } from './models';
import { countsForPlayers, isImportLossDuplicate } from './match-utils';
import {
  OPPONENT_MIN_GAMES,
  deckLabel,
  didWin,
  durationMinutes,
  eliminationStats,
  opponentStats,
  turnOrderStats,
} from './match-insights';

/**
 * Jahresquiz: reine Funktionen (Fragen aus den Partien eines Jahres, Punkte, Pod-Einteilung für den
 * anschließenden Draft, Jahresrangliste für die Siegerehrung). Zustand und Datenbank liegen in
 * year-quiz.service.ts.
 */

/** Eine Frage samt Lösung - so baut der Quizmaster sie, gespeichert wird die Lösung getrennt. */
export interface QuizQuestionDraft {
  /** 'custom' oder der Schlüssel des Generators, z. B. 'mostWins' bzw. 'player.bestDeck'. */
  kind: string;
  text: string;
  options: string[];
  correct: number;
  /** Bei Fragen zu einem Spieler: um wen es geht. */
  player?: string;
}

/** Frage, wie die Teilnehmer sie sehen (ohne Lösung). */
export interface QuizQuestion {
  text: string;
  options: string[];
}

/** Übersetzer mit Platzhaltern, wie I18nService.t(). */
export type QuizTranslate = (key: string, vars?: Record<string, string | number>) => string;

export const QUIZ_OPTION_COUNT = 4;
export const QUIZ_DEFAULT_COUNT = 20;

/** Mindestpartien für Winrate-Fragen - sonst gewinnt, wer einmal gespielt und gewonnen hat. */
const MIN_GAMES_FOR_RATE = 5;
/** Mindestpartien eines Decks für "bestes Deck". */
const MIN_GAMES_FOR_DECK = 3;

/** Partien eines Jahres, die in die Statistik zählen. */
export function matchesOfYear(matches: readonly Match[], year: number): Match[] {
  return matches.filter(
    (m) => m.countsInGeneralStats !== false && new Date(m.date).getFullYear() === year,
  );
}

/**
 * Live erfasste Partie mit echtem Zeitpunkt. Die Excel-Importe tragen alle dasselbe Datum (vor
 * LIVE_TRACKING_START_DATE bzw. der 31.12. ihres Jahres, also ggf. in der Zukunft) - für alles,
 * was von der Reihenfolge oder vom Datum abhängt (Siegesserie, Monat, Dauer), taugen sie nicht.
 */
export function isLiveTracked(m: Match, now = Date.now()): boolean {
  const t = new Date(m.date).getTime();
  return t >= LIVE_TRACKING_START_DATE.getTime() && t <= now && !isImportLossDuplicate(m);
}

/** Jahre, in denen es Partien gibt, neuestes zuerst. */
export function quizYears(matches: readonly Match[]): number[] {
  return [...new Set(matches.map((m) => new Date(m.date).getFullYear()))]
    .filter((y) => Number.isFinite(y))
    .sort((a, b) => b - a);
}

/** Spieler, die in diesem Jahr mindestens eine Partie haben, meiste Partien zuerst. */
export function playersOfYear(matches: readonly Match[], year: number): string[] {
  const games = new Map<string, number>();
  for (const m of matchesOfYear(matches, year).filter(countsForPlayers)) {
    for (const p of m.players) inc(games, p.name);
  }
  return ranked(games).map(([n]) => n);
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Nach Wert absteigend sortierte Einträge. */
function ranked(map: Map<string, number>): [string, number][] {
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function inc(map: Map<string, number>, key: string, by = 1): void {
  map.set(key, (map.get(key) ?? 0) + by);
}

function only(map: Map<string, number>, keys: ReadonlySet<string>): Map<string, number> {
  return new Map([...map].filter(([k]) => keys.has(k)));
}

/**
 * Antwortmöglichkeiten: die richtige plus Ablenker (zuerst die knapp dahinter, dann der Rest),
 * gemischt. null, wenn es keinen eindeutigen Ersten oder keinen einzigen Ablenker gibt.
 */
function choiceQuestion(
  kind: string,
  text: string,
  list: [string, number][],
  random: () => number,
  pool: readonly string[] = [],
  player?: string,
): QuizQuestionDraft | null {
  if (list.length === 0) return null;
  const [top, second] = list;
  if (top[1] <= 0 || (second && second[1] === top[1])) return null;
  const others = [...list.slice(1).map(([name]) => name), ...pool].filter(
    (n, i, all) => n !== top[0] && all.indexOf(n) === i,
  );
  if (others.length === 0) return null;
  const close = others.slice(0, 2);
  const rest = shuffle(others.slice(2), random);
  const options = shuffle([top[0], ...[...close, ...rest].slice(0, QUIZ_OPTION_COUNT - 1)], random);
  return { kind, text, options, correct: options.indexOf(top[0]), player };
}

/** Zahlenfrage: richtige Zahl plus drei plausible Nachbarn. */
function numberQuestion(
  kind: string,
  text: string,
  value: number,
  random: () => number,
  unit = '',
  player?: string,
): QuizQuestionDraft {
  const step = Math.max(1, Math.round(value * 0.15));
  const candidates = [-3, -2, -1, 1, 2, 3]
    .map((k) => value + k * step)
    .filter((n) => n > 0 && n !== value);
  const picks = shuffle(candidates, random).slice(0, QUIZ_OPTION_COUNT - 1);
  const numbers = shuffle([value, ...picks], random);
  return {
    kind,
    text,
    options: numbers.map((n) => `${n}${unit}`),
    correct: numbers.indexOf(value),
    player,
  };
}

/** Eine Frage mit fester richtiger Antwort und vorgegebenen Ablenkern. */
function fixedQuestion(
  kind: string,
  text: string,
  answer: string,
  distractors: readonly string[],
  random: () => number,
  player?: string,
): QuizQuestionDraft | null {
  const others = [...new Set(distractors)].filter((d) => d !== answer);
  if (others.length === 0) return null;
  const options = shuffle([answer, ...others.slice(0, QUIZ_OPTION_COUNT - 1)], random);
  return { kind, text, options, correct: options.indexOf(answer), player };
}

/** Kennzahlen je Spieler über die Partien eines Jahres. */
interface PlayerYear {
  games: number;
  wins: number;
  commanderGames: Map<string, number>;
  /** Deck-Bezeichnung → [Partien, Siege] */
  decks: Map<string, [number, number]>;
}

/**
 * Fragen zu den Partien eines Jahres für die ausgewählten Spieler: etwa die Hälfte über die ganze
 * Runde ("Wer von euch …"), der Rest je Spieler (bestes Deck, Lieblings-Commander, Nemesis …),
 * reihum verteilt. Jede Frage hat eine eindeutige Antwort - bei Gleichstand entfällt sie.
 * `lang` nur für die Monatsnamen.
 */
export function generateYearQuiz(
  allMatches: readonly Match[],
  year: number,
  selected: readonly string[],
  t: QuizTranslate,
  lang: string,
  count = QUIZ_DEFAULT_COUNT,
  random: () => number = Math.random,
): QuizQuestionDraft[] {
  const matches = matchesOfYear(allMatches, year);
  const personal = matches.filter(countsForPlayers);
  const games = matches.filter((m) => !isImportLossDuplicate(m));
  const tracked = games.filter((m) => isLiveTracked(m));
  if (games.length === 0 || selected.length === 0) return [];
  const sel = new Set(selected);
  const y = { year };
  const group: (QuizQuestionDraft | null)[] = [];

  // --- Kennzahlen ---
  const stats = new Map<string, PlayerYear>();
  const commanderGames = new Map<string, number>();
  const commanderWins = new Map<string, number>();
  const commanderPlayers = new Map<string, Map<string, number>>();
  for (const m of personal) {
    for (const p of m.players) {
      const s = stats.get(p.name) ?? {
        games: 0,
        wins: 0,
        commanderGames: new Map(),
        decks: new Map(),
      };
      const won = didWin(m, p.name);
      s.games++;
      if (won) s.wins++;
      if (p.commander) {
        inc(s.commanderGames, p.commander);
        inc(commanderGames, p.commander);
        if (won) inc(commanderWins, p.commander);
        const by = commanderPlayers.get(p.commander) ?? new Map<string, number>();
        inc(by, p.name);
        commanderPlayers.set(p.commander, by);
      }
      const label = deckLabel(p);
      if (label) {
        const d = s.decks.get(label) ?? [0, 0];
        s.decks.set(label, [d[0] + 1, d[1] + (won ? 1 : 0)]);
      }
      stats.set(p.name, s);
    }
  }
  const metric = (f: (s: PlayerYear) => number) =>
    new Map([...stats].filter(([n]) => sel.has(n)).map(([n, s]) => [n, f(s)] as [string, number]));
  const players = selected.filter((n) => stats.has(n));
  const commanders = ranked(commanderGames).map(([n]) => n);

  // --- Fragen an die ganze Runde ---
  group.push(
    choiceQuestion(
      'mostWins',
      t('quiz.q.mostWins', y),
      ranked(metric((s) => s.wins)),
      random,
      players,
    ),
  );
  group.push(
    choiceQuestion('mostGames', t('quiz.q.mostGames', y), ranked(metric((s) => s.games)), random),
  );
  group.push(
    choiceQuestion(
      'mostLosses',
      t('quiz.q.mostLosses', y),
      ranked(metric((s) => s.games - s.wins)),
      random,
    ),
  );
  const rates = new Map(
    [...metric((s) => (s.games >= MIN_GAMES_FOR_RATE ? s.wins / s.games : -1))].filter(
      ([, v]) => v >= 0,
    ),
  );
  group.push(
    choiceQuestion(
      'bestWinRate',
      t('quiz.q.bestWinRate', { year, min: MIN_GAMES_FOR_RATE }),
      ranked(rates),
      random,
    ),
  );
  group.push(numberQuestion('totalGames', t('quiz.q.totalGames', y), games.length, random));
  if (commanderGames.size >= 4) {
    group.push(
      numberQuestion('commanderCount', t('quiz.q.commanderCount', y), commanderGames.size, random),
    );
  }
  group.push(
    choiceQuestion('topCommander', t('quiz.q.topCommander', y), ranked(commanderGames), random),
  );
  group.push(
    choiceQuestion(
      'topCommanderWins',
      t('quiz.q.topCommanderWins', y),
      ranked(commanderWins),
      random,
      commanders,
    ),
  );
  const commanderRates = new Map(
    [...commanderGames]
      .filter(([, n]) => n >= MIN_GAMES_FOR_RATE)
      .map(([c, n]) => [c, (commanderWins.get(c) ?? 0) / n] as [string, number]),
  );
  group.push(
    choiceQuestion(
      'bestCommanderRate',
      t('quiz.q.bestCommanderRate', { year, min: MIN_GAMES_FOR_RATE }),
      ranked(commanderRates),
      random,
    ),
  );
  group.push(
    choiceQuestion(
      'mostCommanders',
      t('quiz.q.mostCommanders', y),
      ranked(metric((s) => s.commanderGames.size)),
      random,
    ),
  );

  // Monat - nur live erfasste Partien, die Importe liegen alle auf einem Tag
  const monthName = new Intl.DateTimeFormat(lang, { month: 'long' });
  const months = new Map<string, number>();
  for (const m of tracked) inc(months, monthName.format(new Date(m.date)));
  // Ablenker nur aus Monaten, in denen live erfasst wurde (sonst rät man "vor dem Start" sofort weg)
  const firstMonth = tracked.length
    ? Math.min(...tracked.map((m) => new Date(m.date).getMonth()))
    : 0;
  const allMonths = Array.from({ length: 12 }, (_, i) => i)
    .filter((i) => i >= firstMonth)
    .map((i) => monthName.format(new Date(year, i, 15)));
  if (tracked.length >= 10) {
    group.push(
      choiceQuestion(
        'busiestMonth',
        t('quiz.q.busiestMonth', y),
        ranked(months),
        random,
        allMonths,
      ),
    );
  }

  // Siegarten ("Anderes"/unbekannt ist keine Antwort)
  const conditions = new Map<string, number>();
  const conditionWinners = new Map<string, Map<string, number>>();
  for (const m of games) {
    if (!m.winCondition || m.winCondition === 'other') continue;
    inc(conditions, m.winCondition);
    const by = conditionWinners.get(m.winCondition) ?? new Map<string, number>();
    for (const p of m.players) if (didWin(m, p.name) && sel.has(p.name)) inc(by, p.name);
    conditionWinners.set(m.winCondition, by);
  }
  const label = (k: string) => t(`stats.winCondition.${k}`);
  if ([...conditions.values()].reduce((a, b) => a + b, 0) >= 5) {
    const list = ranked(conditions).map(([k, n]) => [label(k), n] as [string, number]);
    const pool = ['combat', 'commander_damage', 'combo', 'poison', 'mill'].map(label);
    group.push(
      choiceQuestion('topWinCondition', t('quiz.q.topWinCondition', y), list, random, pool),
    );
    for (const [cond, by] of conditionWinners) {
      if ([...by.values()].reduce((a, b) => a + b, 0) < 3) continue;
      group.push(
        choiceQuestion(
          `winsBy.${cond}`,
          t('quiz.q.winsByCondition', { year, condition: label(cond) }),
          ranked(by),
          random,
          players,
        ),
      );
    }
  }

  // Längste Siegesserie - nur live erfasste Partien in echter Reihenfolge
  const streaks = new Map<string, number>();
  const chronological = tracked
    .filter(countsForPlayers)
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const name of players) {
    let streak = 0;
    let best = 0;
    for (const m of chronological) {
      if (!m.players.some((p) => p.name === name)) continue;
      streak = didWin(m, name) ? streak + 1 : 0;
      best = Math.max(best, streak);
    }
    if (best > 0) streaks.set(name, best);
  }
  group.push(
    choiceQuestion('longestStreak', t('quiz.q.longestStreak', y), ranked(streaks), random, players),
  );

  // Rauswürfe
  const elim = eliminationStats(games).filter((s) => sel.has(s.name));
  if (elim.some((s) => s.kills > 0)) {
    const kills = new Map(elim.map((s) => [s.name, s.kills] as [string, number]));
    group.push(
      choiceQuestion('mostKills', t('quiz.q.mostKills', y), ranked(kills), random, players),
    );
    const deaths = new Map(elim.map((s) => [s.name, s.deaths] as [string, number]));
    group.push(
      choiceQuestion('mostDeaths', t('quiz.q.mostDeaths', y), ranked(deaths), random, players),
    );
  }

  // Längste Partie: erst wer, dann wie lange - zwei getrennte Fragen
  const timed = tracked
    .map((m) => ({ m, minutes: durationMinutes(m) }))
    .filter((x): x is { m: Match; minutes: number } => x.minutes !== null && x.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes);
  if (timed.length >= 5 && timed[0].minutes !== timed[1].minutes) {
    const longest = timed[0];
    const winners = longest.m.players.filter((p) => didWin(longest.m, p.name)).map((p) => p.name);
    if (winners.length === 1) {
      const table = longest.m.players.map((p) => p.name);
      group.push(
        fixedQuestion(
          'longestGame',
          t('quiz.q.longestGame', y),
          winners[0],
          shuffle(
            [...table, ...players].filter((n) => n !== winners[0]),
            random,
          ),
          random,
        ),
      );
    }
    group.push(
      numberQuestion(
        'longestGameMinutes',
        t('quiz.q.longestGameMinutes', y),
        Math.round(longest.minutes),
        random,
        ' min',
      ),
    );
    const avg = Math.round(timed.reduce((a, x) => a + x.minutes, 0) / timed.length);
    group.push(numberQuestion('avgDuration', t('quiz.q.avgDuration', y), avg, random, ' min'));
  }

  // Schnellster Sieg: wer und in welchem Zug - ebenfalls getrennt
  const fastest = games
    .filter((m) => typeof m.winTurn === 'number' && m.winTurn > 0)
    .sort((a, b) => a.winTurn! - b.winTurn!);
  if (fastest.length >= 3 && fastest[1].winTurn !== fastest[0].winTurn) {
    const m = fastest[0];
    const winners = m.players.filter((p) => didWin(m, p.name)).map((p) => p.name);
    if (winners.length === 1) {
      const table = m.players.map((p) => p.name);
      group.push(
        fixedQuestion(
          'fastestWin',
          t('quiz.q.fastestWin', y),
          winners[0],
          shuffle(
            [...table, ...players].filter((n) => n !== winners[0]),
            random,
          ),
          random,
        ),
      );
    }
    group.push(numberQuestion('fastestWinTurn', t('quiz.q.fastestWinTurn', y), m.winTurn!, random));
  }
  const turns = games
    .map((m) => m.winTurn)
    .filter((n): n is number => typeof n === 'number' && n > 0);
  if (turns.length >= 5) {
    const avg = Math.round(turns.reduce((a, b) => a + b, 0) / turns.length);
    group.push(numberQuestion('avgWinTurn', t('quiz.q.avgWinTurn', y), avg, random));
  }

  // Startplatz mit der besten Winrate
  const seats = turnOrderStats(games).filter((s) => s.seat <= 4 && s.games >= 5);
  if (seats.length >= 3) {
    const list = seats
      .map((s) => [t('quiz.seat', { n: s.seat }), s.winRate] as [string, number])
      .sort((a, b) => b[1] - a[1]);
    group.push(choiceQuestion('bestSeat', t('quiz.q.bestSeat', y), list, random));
  }

  // Rivalen: das Paar aus der Runde, das am häufigsten zusammen am Tisch saß
  const pairs = new Map<string, { games: number; a: number; b: number }>();
  for (const m of games) {
    const names = m.players
      .map((p) => p.name)
      .filter((n) => sel.has(n))
      .sort();
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const key = `${names[i]}\u0000${names[j]}`;
        const e = pairs.get(key) ?? { games: 0, a: 0, b: 0 };
        e.games++;
        if (didWin(m, names[i])) e.a++;
        if (didWin(m, names[j])) e.b++;
        pairs.set(key, e);
      }
    }
  }
  const rival = [...pairs].sort((x, z) => z[1].games - x[1].games)[0];
  if (rival && rival[1].games >= 5) {
    const [a, b] = rival[0].split('\u0000');
    const e = rival[1];
    const even = t('quiz.even');
    const answer = e.a === e.b ? even : e.a > e.b ? a : b;
    group.push(
      fixedQuestion(
        'rivals',
        t('quiz.q.rivals', { a, b, n: e.games }),
        answer,
        [a, b, even],
        random,
      ),
    );
  }

  // --- Fragen zu einzelnen Spielern ---
  const perPlayer = new Map<string, QuizQuestionDraft[]>();
  for (const name of players) {
    const s = stats.get(name)!;
    const list: (QuizQuestionDraft | null)[] = [];
    const v = { year, name };
    if (s.commanderGames.size >= 2) {
      list.push(
        choiceQuestion(
          'player.topCommander',
          t('quiz.q.playerTopCommander', v),
          ranked(s.commanderGames),
          random,
          commanders,
          name,
        ),
      );
    }
    const decks = new Map(
      [...s.decks]
        .filter(([, [n]]) => n >= MIN_GAMES_FOR_DECK)
        .map(([d, [n, w]]) => [d, w / n] as [string, number]),
    );
    if (decks.size >= 2) {
      list.push(
        choiceQuestion(
          'player.bestDeck',
          t('quiz.q.playerBestDeck', { ...v, min: MIN_GAMES_FOR_DECK }),
          ranked(decks),
          random,
          [...s.decks.keys()],
          name,
        ),
      );
    }
    const opponents = opponentStats(personal, name).filter((o) => o.games >= OPPONENT_MIN_GAMES);
    const lostTo = new Map(opponents.map((o) => [o.name, o.lostTo / o.games] as [string, number]));
    const others = players.filter((n) => n !== name);
    list.push(
      choiceQuestion(
        'player.nemesis',
        t('quiz.q.playerNemesis', v),
        ranked(lostTo),
        random,
        others,
        name,
      ),
    );
    const beat = new Map(
      opponents
        .filter((o) => o.beat > 0)
        .map((o) => [o.name, o.beat / o.games] as [string, number]),
    );
    list.push(
      choiceQuestion(
        'player.victim',
        t('quiz.q.playerVictim', v),
        ranked(beat),
        random,
        others,
        name,
      ),
    );
    if (s.games >= 5) {
      list.push(
        numberQuestion('player.games', t('quiz.q.playerGames', v), s.games, random, '', name),
      );
      list.push(
        numberQuestion(
          'player.winRate',
          t('quiz.q.playerWinRate', v),
          Math.round((s.wins / s.games) * 100),
          random,
          ' %',
          name,
        ),
      );
    }
    perPlayer.set(
      name,
      shuffle(
        list.filter((q): q is QuizQuestionDraft => q !== null && q.options.length >= 2),
        random,
      ),
    );
  }
  // "Wer spielt …?" - ein Commander, den fast nur eine Person spielt
  const signature = [...commanderPlayers]
    .map(([cmd, by]) => ({ cmd, list: ranked(only(by, sel)) }))
    .filter((x) => x.list.length >= 1 && x.list[0][1] >= 3)
    .sort((a, b) => b.list[0][1] - a.list[0][1]);
  for (const { cmd, list } of signature.slice(0, 3)) {
    const owner = list[0][0];
    const q = choiceQuestion(
      'player.whoPlays',
      t('quiz.q.whoPlays', { year, commander: cmd }),
      list,
      random,
      players,
      owner,
    );
    if (q) perPlayer.get(owner)?.push(q);
  }

  // --- Auswahl: halb Runde, halb Spieler (reihum), Rest aus dem anderen Topf ---
  const valid = group.filter((q): q is QuizQuestionDraft => q !== null && q.options.length >= 2);
  const first = ['mostWins', 'totalGames', 'topCommander', 'longestStreak'];
  const groupPool = [
    ...valid.filter((q) => first.includes(q.kind)),
    ...shuffle(
      valid.filter((q) => !first.includes(q.kind)),
      random,
    ),
  ];
  const playerQueue: QuizQuestionDraft[] = [];
  const queues = shuffle(
    [...perPlayer.values()].filter((l) => l.length > 0),
    random,
  ).map((l) => [...l]);
  // Reihum je Spieler, dabei immer die Art, die bisher am seltensten dran war
  const used = new Map<string, number>();
  while (queues.some((l) => l.length > 0)) {
    for (const l of queues) {
      if (l.length === 0) continue;
      let best = 0;
      l.forEach((q, i) => {
        if ((used.get(q.kind) ?? 0) < (used.get(l[best].kind) ?? 0)) best = i;
      });
      const [q] = l.splice(best, 1);
      inc(used, q.kind);
      playerQueue.push(q);
    }
  }
  const groupTarget = Math.ceil(count / 2);
  const groupPick = groupPool.slice(0, Math.max(groupTarget, count - playerQueue.length));
  const playerPick = playerQueue.slice(0, count - Math.min(groupPick.length, count));
  const out: QuizQuestionDraft[] = [];
  const g = [...groupPick];
  const p = [...playerPick];
  while ((g.length || p.length) && out.length < count) {
    if (g.length) out.push(g.shift()!);
    if (p.length && out.length < count) out.push(p.shift()!);
  }
  return out;
}

/** Punkte je Teilnehmer: eine je richtiger Antwort. Unbekannte Lösungen (null) zählen nicht. */
export function quizScores(
  participants: readonly string[],
  answers: readonly { participant: string; questionIndex: number; choice: number }[],
  solutions: readonly (number | null)[],
): Map<string, number> {
  const scores = new Map(participants.map((p) => [p, 0] as [string, number]));
  for (const a of answers) {
    if (!scores.has(a.participant)) continue;
    const correct = solutions[a.questionIndex];
    if (correct !== null && correct !== undefined && correct === a.choice)
      inc(scores, a.participant);
  }
  return scores;
}

export interface QuizRank {
  name: string;
  points: number;
  /** Platz, gleiche Punkte = gleicher Platz. */
  place: number;
}

export function quizRanking(scores: Map<string, number>): QuizRank[] {
  const list = ranked(scores);
  const out: QuizRank[] = [];
  list.forEach(([name, points], i) => {
    const place = i > 0 && list[i - 1][1] === points ? out[i - 1].place : i + 1;
    out.push({ name, points, place });
  });
  return out;
}

/**
 * Einteilung in Draft-Pods nach der Quiz-Rangliste, im Schlangenmuster (1-2, 4-3, 5-6 …), damit
 * kein Pod alle Quiz-Sieger bekommt. Innerhalb des Pods stehen die Spieler in Rangfolge: der
 * Beste wählt zuerst seinen Platz.
 */
export function draftPods(ranking: readonly string[], podCount = 2): string[][] {
  const count = Math.max(1, Math.min(podCount, ranking.length));
  const pods: string[][] = Array.from({ length: count }, () => []);
  ranking.forEach((name, i) => {
    const round = Math.floor(i / count);
    const pos = i % count;
    pods[round % 2 === 0 ? pos : count - 1 - pos].push(name);
  });
  return pods;
}

export interface YearStanding {
  name: string;
  games: number;
  wins: number;
  winRate: number;
  /** Genug Partien für die Wertung. */
  qualified: boolean;
}

/**
 * Jahresrangliste der Gruppe für die Siegerehrung: Winrate über alle Partien des Jahres (inklusive
 * der Turnierpartien, sofern das Turnier in die Statistik zählt), wer weniger als `minGames`
 * Partien hat, steht ohne Wertung darunter - dieselbe Regel wie die Rangliste im Statistik-Tab.
 */
export function yearStandings(
  matches: readonly Match[],
  year: number,
  minGames = 10,
): YearStanding[] {
  const games = new Map<string, number>();
  const wins = new Map<string, number>();
  for (const m of matchesOfYear(matches, year).filter(countsForPlayers)) {
    for (const p of m.players) {
      inc(games, p.name);
      if (didWin(m, p.name)) inc(wins, p.name);
    }
  }
  return [...games]
    .map(([name, n]) => {
      const w = wins.get(name) ?? 0;
      return { name, games: n, wins: w, winRate: (w / n) * 100, qualified: n >= minGames };
    })
    .sort(
      (a, b) =>
        Number(b.qualified) - Number(a.qualified) ||
        b.winRate - a.winRate ||
        b.games - a.games ||
        a.name.localeCompare(b.name),
    );
}
