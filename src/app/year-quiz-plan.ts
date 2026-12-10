import { Match, MatchPlayer } from './models';
import { countsForPlayers, isImportLossDuplicate } from './match-utils';
import { sortColors } from './color-combo-names';
import {
  didWin,
  durationMinutes,
  eliminationStats,
  opponentStats,
  turnOrderStats,
} from './match-insights';
import {
  OptionOf,
  QUIZ_OPTION_COUNT,
  QuestionHead,
  QuizHint,
  QuizOption,
  QuizQuestionDraft,
  asCard,
  inc,
  isLiveTracked,
  numberQuestion,
  plain,
  quizMatchesOfYear,
  ranked,
  recordedSince,
  shuffle,
} from './year-quiz';

/**
 * Festes Jahresquiz 2026 (zusammen mit dem User im Chat geplant, 08.12.2026): Statt zufälliger
 * Fragen stehen Fragen, "Wer bin ich"-Personen samt Hinweisen und die Karten des Karten-Rätsels
 * hier fest - die Antworten rechnet die App trotzdem erst am Abend aus den Partien aus.
 * Gilt nur für PLANNED_QUIZ_YEAR, danach würfelt generateYearQuiz() wieder.
 *
 * Abweichend vom Zufallsquiz:
 * - keine 15er-Regel (QUIZ_MIN_RECORDED), erfasste Werte stehen nur mit "erfasst seit …" da;
 * - Farben kommen aus dem Commander jeder Partie (so zählen Precons und Importe mit);
 * - Gleichstand nennt alle (Antwort mit `tied`, Hinweis mit "…Keys"/"…Combos"), statt zu entfallen.
 */
export const PLANNED_QUIZ_YEAR = 2026;

/**
 * Set des Jahresabschluss-Turniers 2026 (Wunsch des Users, 10.12.2026): Mystery Booster Commander
 * Edition (Secret Lair, Oktober 2026). Das Turnier trägt es, und damit jede seiner Partien - im
 * Tracker wie beim von Hand eingetragenen Ergebnis. Felder wie SelectedDraftSet (id = Scryfall-Set-ID).
 */
export const YEAR_EVENT_DRAFT_SET = {
  id: 'a4135564-9f37-4aaf-963a-90666f843e0d',
  code: 'mbc',
  name: 'Mystery Booster Commander Edition',
  releasedAt: '2026-10-19',
  set_type: 'draft_innovation',
};

/** Karten des Karten-Rätsels 2026, in dieser Reihenfolge. */
export const PLANNED_CARDS_2026 = [
  'Sol Ring',
  'Swords to Plowshares',
  'Cultivate',
  'Blasphemous Act',
  'Rhystic Study',
  'Toxic Deluge',
];

export type WhoAmIHintKind =
  | 'games'
  | 'topColor'
  | 'flopColor'
  | 'topCombo'
  | 'topCommander'
  | 'nemesis'
  | 'victim'
  | 'longestGameWinner'
  | 'preconGames'
  | 'commanderCount'
  | 'deckCount'
  | 'topCards'
  | 'bestDeck';

/** "Wer bin ich" 2026: Person (Spielername in den Daten) und ihre Hinweise in dieser Reihenfolge. */
export const WHOAMI_PLAN_2026: { player: string; hints: WhoAmIHintKind[] }[] = [
  {
    player: 'Adrian',
    hints: ['victim', 'topColor', 'games', 'longestGameWinner', 'topCommander'],
  },
  { player: 'Michi', hints: ['games', 'topColor', 'topCombo', 'topCommander', 'preconGames'] },
  {
    player: 'Theodor',
    hints: ['games', 'topColor', 'topCombo', 'topCommander', 'commanderCount'],
  },
  { player: 'Fabian', hints: ['topColor', 'deckCount', 'topCards', 'topCombo', 'bestDeck'] },
  { player: 'Bene', hints: ['topColor', 'deckCount', 'topCards', 'topCombo', 'nemesis'] },
  { player: 'Maik', hints: ['games', 'topColor', 'flopColor', 'topCombo', 'topCommander'] },
];

/** Bestes Deck einer Person im Hinweis: erst ab so vielen Partien (Wunsch des Users: 3). */
export const PLAN_BEST_DECK_MIN = 3;
/** Commander mit der besten Winrate (Frage 8): erst ab so vielen Partien. */
export const PLAN_COMMANDER_RATE_MIN = 5;

/** Was die App zum festen Quiz zusätzlich zu den Partien lädt. */
export interface QuizPlanData {
  /** Commander-Name → Farbidentität (nur WUBRG, sortiert; "" = farblos). */
  commanderColors: ReadonlyMap<string, string>;
  /** Deck-ID → Kartennamen (ohne Länder, Maybeboard und Marken, je Karte einmal, mit Commander). */
  deckCards: ReadonlyMap<string, readonly string[]>;
  /** Karten, die bei "meistgespielte Karten" nicht zählen (Mana-Artefakte wie Sol Ring). */
  excludedCards: ReadonlySet<string>;
}

const COLORS = ['W', 'U', 'B', 'R', 'G'];

/** Farbidentität eines Spielers in einer Partie aus Commander und Partner, null = unbekannt. */
export function playerColors(
  p: MatchPlayer,
  commanderColors: ReadonlyMap<string, string>,
): string | null {
  if (!p.commander) return null;
  const main = commanderColors.get(p.commander);
  if (main === undefined) return null;
  const partner = p.partnerCommander ? (commanderColors.get(p.partnerCommander) ?? '') : '';
  return sortColors([...new Set([...main, ...partner])].filter((c) => COLORS.includes(c))).join('');
}

/**
 * Schlüssel eines Decks wie in der Statistik-Übersicht ("Decks & Commander"): eigene Decks je
 * Deck-ID, Precons und Partien ohne verknüpftes Deck je Commander.
 */
export function overviewDeckKey(p: MatchPlayer): string | null {
  if (p.deckId && p.deckIsPrecon !== true) return `d:${p.deckId}`;
  return p.commander ? `c:${p.commander}` : null;
}

/** Alle Ersten einer absteigend sortierten Rangliste (Gleichstand), leer ohne positiven Wert. */
export function topTied(list: readonly [string, number][]): string[] {
  if (list.length === 0 || list[0][1] <= 0) return [];
  return list.filter(([, n]) => n === list[0][1]).map(([k]) => k);
}

/** Alle Letzten einer Rangliste (Gleichstand). */
export function bottomTied(list: readonly [string, number][]): string[] {
  if (list.length === 0) return [];
  const min = Math.min(...list.map(([, n]) => n));
  return list.filter(([, n]) => n === min).map(([k]) => k);
}

/**
 * Multiple Choice mit Gleichstand: alle gleichauf Ersten (bzw. bei `lowest` Letzten) sind eine
 * Antwort, die Ablenker kommen aus dem Rest der Liste und `pool`. null ohne Antwort oder Ablenker.
 */
export function planChoice(
  head: QuestionHead,
  list: readonly [string, number][],
  random: () => number,
  pool: readonly string[] = [],
  optionOf: OptionOf = plain,
  lowest = false,
): QuizQuestionDraft | null {
  const winners = lowest ? bottomTied(list) : topTied(list);
  if (winners.length === 0) return null;
  const order = lowest ? [...list].reverse() : list;
  const others = [...order.map(([k]) => k), ...pool].filter(
    (k, i, all) => !winners.includes(k) && all.indexOf(k) === i,
  );
  if (others.length === 0) return null;
  const close = others.slice(0, 2);
  const rest = shuffle(others.slice(2), random);
  const answer: QuizOption = { ...optionOf(winners[0]) };
  if (winners.length > 1) answer.tied = winners.slice(1).map(optionOf);
  const options = shuffle(
    [answer, ...[...close, ...rest].slice(0, QUIZ_OPTION_COUNT - 1).map(optionOf)],
    random,
  );
  return { ...head, options, correct: options.indexOf(answer) };
}

/** Kennzahlen einer Person im Jahr. */
interface PersonYear {
  games: number;
  preconGames: number;
  colors: Map<string, number>;
  combos: Map<string, number>;
  commanders: Map<string, number>;
  /** Übersichts-Schlüssel → Deck (Name, Partien, Siege, Deck-ID). */
  decks: Map<
    string,
    { label: string; card?: string; deckId?: string; games: number; wins: number }
  >;
}

function peopleOf(
  personal: readonly Match[],
  commanderColors: ReadonlyMap<string, string>,
): Map<string, PersonYear> {
  const out = new Map<string, PersonYear>();
  for (const m of personal) {
    for (const p of m.players) {
      const s = out.get(p.name) ?? {
        games: 0,
        preconGames: 0,
        colors: new Map(),
        combos: new Map(),
        commanders: new Map(),
        decks: new Map(),
      };
      s.games++;
      if (p.deckIsPrecon) s.preconGames++;
      if (p.commander) inc(s.commanders, p.commander);
      const colors = playerColors(p, commanderColors);
      if (colors !== null) {
        inc(s.combos, colors || '-');
        for (const c of colors) inc(s.colors, c);
      }
      const key = overviewDeckKey(p);
      if (key) {
        const d = s.decks.get(key) ?? {
          label: key.startsWith('d:') ? (p.deckName ?? p.commander ?? '?') : p.commander!,
          card: p.commander,
          deckId: key.startsWith('d:') ? p.deckId : undefined,
          games: 0,
          wins: 0,
        };
        d.games++;
        if (didWin(m, p.name)) d.wins++;
        s.decks.set(key, d);
      }
      out.set(p.name, s);
    }
  }
  return out;
}

/**
 * Meistgespielte Karten einer Person: jede Karte zählt so oft, wie die Decks, in denen sie steckt,
 * von ihr gespielt wurden. Gleichstand: die Karte in mehr Decks, dann alphabetisch.
 */
export function topCardsOf(
  personal: readonly Match[],
  player: string,
  deckCards: ReadonlyMap<string, readonly string[]>,
  excluded: ReadonlySet<string>,
  count = 3,
): string[] {
  const deckGames = new Map<string, number>();
  for (const m of personal) {
    for (const p of m.players) if (p.name === player && p.deckId) inc(deckGames, p.deckId);
  }
  const games = new Map<string, number>();
  const decks = new Map<string, number>();
  for (const [deckId, n] of deckGames) {
    for (const card of new Set(deckCards.get(deckId) ?? [])) {
      if (excluded.has(card)) continue;
      inc(games, card, n);
      inc(decks, card);
    }
  }
  return [...games]
    .sort(
      ([a, x], [b, y]) => y - x || (decks.get(b) ?? 0) - (decks.get(a) ?? 0) || a.localeCompare(b),
    )
    .slice(0, count)
    .map(([card]) => card);
}

/** Längste Partie des Jahres (live erfasst, mit Dauer), null ohne. */
function longestGame(tracked: readonly Match[]): { match: Match; minutes: number } | null {
  let best: { match: Match; minutes: number } | null = null;
  for (const match of tracked) {
    const minutes = durationMinutes(match);
    if (minutes !== null && minutes > 0 && (!best || minutes > best.minutes)) {
      best = { match, minutes };
    }
  }
  return best;
}

const joinNames = (names: readonly string[]) => names.join(' & ');

/** Die Hinweise einer Person in der geplanten Reihenfolge; fehlt ein Wert, entfällt der Hinweis. */
export function plannedHints(
  player: string,
  kinds: readonly WhoAmIHintKind[],
  allMatches: readonly Match[],
  year: number,
  data: QuizPlanData,
): QuizHint[] {
  const matches = quizMatchesOfYear(allMatches, year);
  const personal = matches.filter(countsForPlayers);
  const tracked = matches.filter((m) => isLiveTracked(m));
  const s = peopleOf(personal, data.commanderColors).get(player);
  if (!s) return [];
  const hints: QuizHint[] = [];
  for (const kind of kinds) {
    switch (kind) {
      case 'games':
        hints.push({ key: 'quiz.hint.games', vars: { n: s.games, year } });
        break;
      case 'topColor': {
        const top = topTied(ranked(s.colors));
        if (top.length) {
          hints.push({
            key: 'quiz.hint.topColor',
            vars: { colorKeys: top.map((c) => `pip.${c}`).join('|') },
          });
        }
        break;
      }
      case 'flopColor': {
        // Auch Farben, die nie vorkamen - "welche Farbe spiele ich nie"
        const all = COLORS.map((c) => [c, s.colors.get(c) ?? 0] as [string, number]);
        const flop = bottomTied(all);
        if (flop.length && flop.length < COLORS.length) {
          hints.push({
            key: 'quiz.hint.plan.flopColor',
            vars: { colorKeys: flop.map((c) => `pip.${c}`).join('|') },
          });
        }
        break;
      }
      case 'topCombo': {
        const top = topTied(ranked(s.combos));
        if (top.length) {
          hints.push({ key: 'quiz.hint.plan.topCombo', vars: { comboCombos: top.join('|') } });
        }
        break;
      }
      case 'topCommander': {
        const top = topTied(ranked(s.commanders));
        if (top.length) {
          hints.push({
            key: 'quiz.hint.topCommander',
            vars: { commander: joinNames(top), cardList: top.join('|') },
          });
        }
        break;
      }
      case 'nemesis': {
        const lost = new Map(
          opponentStats(personal, player).map((o) => [o.name, o.lostTo] as [string, number]),
        );
        const top = topTied(ranked(lost));
        if (top.length) hints.push({ key: 'quiz.hint.nemesis', vars: { name: joinNames(top) } });
        break;
      }
      case 'victim': {
        // Statt der Nemesis bei Adrian: er verliert gegen sechs Leute gleich oft (Rückmeldung des
        // Users, 09.12.2026)
        const beat = new Map(
          opponentStats(personal, player).map((o) => [o.name, o.beat] as [string, number]),
        );
        const top = topTied(ranked(beat));
        if (top.length) hints.push({ key: 'quiz.hint.victim', vars: { name: joinNames(top) } });
        break;
      }
      case 'longestGameWinner': {
        const longest = longestGame(tracked);
        if (longest && didWin(longest.match, player)) {
          hints.push({
            key: 'quiz.hint.plan.longestGame',
            vars: { since: recordedSince(tracked, (m) => durationMinutes(m) !== null) ?? '' },
          });
        }
        break;
      }
      case 'preconGames':
        hints.push({
          key: 'quiz.hint.plan.preconGames',
          vars: { n: s.preconGames, total: s.games },
        });
        break;
      case 'commanderCount':
        hints.push({ key: 'quiz.hint.plan.commanderCount', vars: { n: s.commanders.size } });
        break;
      case 'deckCount':
        hints.push({ key: 'quiz.hint.deckCount', vars: { n: s.decks.size } });
        break;
      case 'topCards': {
        const cards = topCardsOf(personal, player, data.deckCards, data.excludedCards);
        if (cards.length) {
          hints.push({
            key: 'quiz.hint.plan.topCards',
            vars: { cards: cards.join(', '), cardList: cards.join('|') },
          });
        }
        break;
      }
      case 'bestDeck': {
        const rates = new Map(
          [...s.decks.values()]
            .filter((d) => d.games >= PLAN_BEST_DECK_MIN)
            .map((d) => [d.label, Math.round((d.wins / d.games) * 100)] as [string, number]),
        );
        const top = topTied(ranked(rates));
        if (top.length) {
          hints.push({
            key: 'quiz.hint.plan.bestDeck',
            vars: {
              deck: joinNames(top),
              min: PLAN_BEST_DECK_MIN,
              // Commander der genannten Decks, fürs Bild am Fernseher
              cardList: [...s.decks.values()]
                .filter((d) => top.includes(d.label) && d.card)
                .map((d) => d.card!)
                .join('|'),
            },
          });
        }
        break;
      }
    }
  }
  return hints;
}

/** "Wer bin ich" 2026 in der geplanten Reihenfolge; wer im Jahr nicht gespielt hat, entfällt. */
export function plannedWhoAmI(
  allMatches: readonly Match[],
  year: number,
  data: QuizPlanData,
): QuizQuestionDraft[] {
  const out: QuizQuestionDraft[] = [];
  for (const { player, hints: kinds } of WHOAMI_PLAN_2026) {
    const hints = plannedHints(player, kinds, allMatches, year, data);
    if (hints.length === 0) continue;
    out.push({
      kind: 'whoami',
      key: 'quiz.whoami.question',
      mode: 'whoami',
      player,
      options: [],
      correct: 0,
      secret: { answer: player, hints },
    });
  }
  return out;
}

/** Partien mit Commander-Format, ohne die doppelten Import-Datensätze. */
function commanderGames(allMatches: readonly Match[], year: number): Match[] {
  return quizMatchesOfYear(allMatches, year).filter(
    (m) => !isImportLossDuplicate(m) && m.format === 'Commander',
  );
}

/** Die 15 Multiple-Choice-Fragen 2026 in fester Reihenfolge; ohne Antwort entfällt eine Frage. */
export function plannedQuestions(
  allMatches: readonly Match[],
  year: number,
  data: QuizPlanData,
  random: () => number = Math.random,
): QuizQuestionDraft[] {
  const matches = quizMatchesOfYear(allMatches, year);
  const personal = matches.filter(countsForPlayers);
  const games = matches.filter((m) => !isImportLossDuplicate(m));
  const tracked = games.filter((m) => isLiveTracked(m));
  const players = ranked(
    personal.reduce((acc, m) => {
      for (const p of m.players) inc(acc, p.name);
      return acc;
    }, new Map<string, number>()),
  ).map(([n]) => n);
  const y = { year };
  const out: (QuizQuestionDraft | null)[] = [];

  // 1. Commander-Partien (mit Cube), Hinweis aufs Vorjahr
  const thisYear = commanderGames(allMatches, year).length;
  if (thisYear > 0) {
    out.push(
      numberQuestion(
        {
          kind: 'plan.commanderGames',
          key: 'quiz.q.plan.commanderGames',
          vars: { year, prevYear: year - 1, prev: commanderGames(allMatches, year - 1).length },
        },
        thisYear,
        random,
      ),
    );
  }

  // 2. Verschiedene Decks - gezählt wie die Statistik-Übersicht ("Decks & Commander": alle
  // Datensätze der Partien im Format Commander, Precons und Partien ohne Deck je Commander)
  const decks = new Map<string, { label: string; card?: string; deckId?: string; games: number }>();
  for (const m of matches.filter((x) => x.format === 'Commander')) {
    for (const p of m.players) {
      const key = overviewDeckKey(p);
      if (!key) continue;
      const d = decks.get(key) ?? {
        label: key.startsWith('d:') ? (p.deckName ?? p.commander ?? '?') : p.commander!,
        card: p.commander,
        deckId: key.startsWith('d:') ? p.deckId : undefined,
        games: 0,
      };
      d.games++;
      decks.set(key, d);
    }
  }
  if (decks.size > 0) {
    out.push(
      numberQuestion(
        { kind: 'plan.deckCount', key: 'quiz.q.deckCount', vars: y },
        decks.size,
        random,
      ),
    );
  }

  // 3. Durchschnittlicher Siegzug
  const turns = games.filter((m) => typeof m.winTurn === 'number' && m.winTurn > 0);
  if (turns.length > 0) {
    const avg = Math.round(turns.reduce((a, m) => a + m.winTurn!, 0) / turns.length);
    out.push(
      numberQuestion(
        {
          kind: 'plan.avgWinTurn',
          key: 'quiz.q.avgWinTurn',
          vars: { year, since: recordedSince(turns, () => true) ?? '' },
        },
        avg,
        random,
      ),
    );
  }

  // 4. Längste Partie in Minuten
  const longest = longestGame(tracked);
  if (longest) {
    out.push(
      numberQuestion(
        {
          kind: 'plan.longestGameMinutes',
          key: 'quiz.q.longestGameMinutes',
          vars: { year, since: recordedSince(tracked, (m) => durationMinutes(m) !== null) ?? '' },
        },
        longest.minutes,
        random,
        ' min',
      ),
    );
  }

  // 5. Startplatz mit den meisten Siegen
  const seats = turnOrderStats(games).filter((s) => s.seat <= 4);
  out.push(
    planChoice(
      {
        kind: 'plan.bestSeat',
        key: 'quiz.q.bestSeat',
        vars: {
          year,
          since: recordedSince(games, (m) => m.players.some((p) => !!p.turnOrder)) ?? '',
        },
      },
      ranked(new Map(seats.map((s) => [String(s.seat), s.wins] as [string, number]))),
      random,
      ['1', '2', '3', '4'],
      (n) => ({ label: n, key: 'quiz.seat', vars: { n } }),
    ),
  );

  // 6. Meiste Rauswürfe, seit sie erfasst werden
  const elimGames = games.filter((m) => m.players.some((p) => !!p.eliminatedBy));
  out.push(
    planChoice(
      {
        kind: 'plan.mostKills',
        key: 'quiz.q.mostKills',
        vars: { year, since: recordedSince(elimGames, () => true) ?? '' },
      },
      ranked(
        new Map(eliminationStats(elimGames).map((s) => [s.name, s.kills] as [string, number])),
      ),
      random,
      players,
    ),
  );

  // 7. Meistgespieltes Deck (Precons und Partien ohne Deck je Commander)
  const deckOption = new Map([...decks.values()].map((d) => [d.label, d]));
  out.push(
    planChoice(
      { kind: 'plan.topDeck', key: 'quiz.q.plan.topDeck', vars: y },
      ranked(new Map([...decks.values()].map((d) => [d.label, d.games] as [string, number]))),
      random,
      [],
      (label) => {
        const d = deckOption.get(label);
        return d?.deckId ? { label, deckId: d.deckId, card: d.card } : { label, card: d?.card };
      },
    ),
  );

  // 8. Commander mit der besten Winrate (ab 5 Partien)
  const commanderGamesMap = new Map<string, number>();
  const commanderWins = new Map<string, number>();
  for (const m of personal) {
    for (const p of m.players) {
      if (!p.commander) continue;
      inc(commanderGamesMap, p.commander);
      if (didWin(m, p.name)) inc(commanderWins, p.commander);
    }
  }
  out.push(
    planChoice(
      {
        kind: 'plan.bestCommanderRate',
        key: 'quiz.q.bestCommanderRate',
        vars: { year, min: PLAN_COMMANDER_RATE_MIN },
      },
      ranked(
        new Map(
          [...commanderGamesMap]
            .filter(([, n]) => n >= PLAN_COMMANDER_RATE_MIN)
            .map(([c, n]) => [c, (commanderWins.get(c) ?? 0) / n] as [string, number]),
        ),
      ),
      random,
      [],
      asCard,
    ),
  );

  // 9.-11. Farben aus dem Commander jeder Partie
  const colorGames = new Map<string, number>();
  const comboGames = new Map<string, number>();
  for (const m of personal) {
    for (const p of m.players) {
      const colors = playerColors(p, data.commanderColors);
      if (colors === null) continue;
      inc(comboGames, colors);
      for (const c of colors) inc(colorGames, c);
    }
  }
  const colorOption: OptionOf = (c) => ({ label: c, key: `pip.${c}`, colors: c });
  const allColors = COLORS.map((c) => [c, colorGames.get(c) ?? 0] as [string, number]).sort(
    (a, b) => b[1] - a[1],
  );
  out.push(
    planChoice(
      { kind: 'plan.topColor', key: 'quiz.q.topColor', vars: y },
      allColors,
      random,
      COLORS,
      colorOption,
    ),
  );
  out.push(
    planChoice(
      { kind: 'plan.flopColor', key: 'quiz.q.plan.flopColor', vars: y },
      allColors,
      random,
      COLORS,
      colorOption,
      true,
    ),
  );
  out.push(
    planChoice(
      { kind: 'plan.topColorCombo', key: 'quiz.q.topColorCombo', vars: y },
      ranked(comboGames),
      random,
      [],
      (k) => ({ label: k, colors: k }),
    ),
  );

  // 12. Meistgespielter Commander
  out.push(
    planChoice(
      { kind: 'plan.topCommander', key: 'quiz.q.topCommander', vars: y },
      ranked(commanderGamesMap),
      random,
      [],
      asCard,
    ),
  );

  // 13. Längste Siegesserie (nur live erfasste Partien in echter Reihenfolge)
  const chronological = tracked
    .filter(countsForPlayers)
    .sort((a, b) => a.date.localeCompare(b.date));
  const streaks = new Map<string, number>();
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
  out.push(
    planChoice(
      {
        kind: 'plan.longestStreak',
        key: 'quiz.q.longestStreak',
        vars: { year, since: recordedSince(tracked, () => true) ?? '' },
      },
      ranked(streaks),
      random,
      players,
    ),
  );

  // 14. Verschiedene Precons
  const precons = new Set(
    personal.flatMap((m) =>
      m.players.filter((p) => p.deckIsPrecon && p.deckId).map((p) => p.deckId!),
    ),
  );
  if (precons.size > 0) {
    out.push(
      numberQuestion(
        { kind: 'plan.preconCount', key: 'quiz.q.preconCount', vars: y },
        precons.size,
        random,
      ),
    );
  }

  // 15. Karte in den meisten Decks, gewichtet nach Partien (Wunsch des Users, 09.12.2026, statt
  // des meistgespielten Brackets): jede Karte zählt einmal je Partie, in der ein Deck mit ihr lief
  const cardGames = new Map<string, number>();
  for (const m of personal) {
    for (const p of m.players) {
      for (const card of p.deckId ? (data.deckCards.get(p.deckId) ?? []) : []) inc(cardGames, card);
    }
  }
  out.push(
    planChoice(
      { kind: 'plan.topCard', key: 'quiz.q.plan.topCard', vars: y },
      ranked(cardGames),
      random,
      [],
      asCard,
    ),
  );

  return out.filter((q): q is QuizQuestionDraft => q !== null);
}

/**
 * Kandidaten, die aus "meistgespielte Karten" fallen: Mana-Artefakte (Artefakt, keine Kreatur,
 * erzeugt Mana) - Sol Ring, Arcane Signet, Talismane. Farbige Rampe wie Cultivate zählt.
 */
export function isManaRock(card: { typeLine?: string; producedMana?: string[] }): boolean {
  const type = card.typeLine ?? '';
  return (
    type.includes('Artifact') && !type.includes('Creature') && (card.producedMana?.length ?? 0) > 0
  );
}
