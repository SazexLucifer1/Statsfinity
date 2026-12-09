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
  QuizCardFace,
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
 * Karten-Rätsel, die Jahres-Awards, Punkte und Aufdecken. Reine Funktionen - Zustand und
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

/** Fragen in Show-Reihenfolge: erst Multiple Choice, dann "Wer bin ich", dann Karten-Rätsel. */
export function orderBlocks<T extends Pick<QuizQuestion, 'mode'>>(questions: readonly T[]): T[] {
  const rank: Record<QuizBlock, number> = { mc: 0, whoami: 1, artwork: 2, estimate: 3 };
  return questions
    .map((q, i) => ({ q, i }))
    .sort((a, b) => rank[blockOf(a.q)] - rank[blockOf(b.q)] || a.i - b.i)
    .map((x) => x.q);
}

// --- Schätzfrage bei Gleichstand ---

/**
 * Sieger der zuletzt aufgelösten Schätzfrage: wer am nächsten am Wert liegt (nur die
 * zugelassenen Spieler). Liegen zwei gleich nah, bleibt es unentschieden (null).
 */
export function estimateWinner(
  questions: readonly Pick<QuizQuestion, 'mode' | 'players'>[],
  answers: readonly { participant: string; questionIndex: number; choice: number }[],
  revealed: readonly (number | null)[],
): string | null {
  for (let i = questions.length - 1; i >= 0; i--) {
    const q = questions[i];
    if (q.mode !== 'estimate') continue;
    const truth = revealed[i];
    if (truth === null || truth === undefined) return null;
    const players = new Set(q.players ?? []);
    const guesses = answers.filter((a) => a.questionIndex === i && players.has(a.participant));
    if (!guesses.length) return null;
    const best = Math.min(...guesses.map((g) => Math.abs(g.choice - truth)));
    const closest = guesses.filter((g) => Math.abs(g.choice - truth) === best);
    return closest.length === 1 ? closest[0].participant : null;
  }
  return null;
}

// --- Punkte ---

/**
 * Punkte für einen richtigen Buzz bei "Wer bin ich" und im Karten-Rätsel: immer 3, egal wie
 * viele Hinweise bzw. Kartenteile schon zu sehen waren (Wunsch des Users, 09.12.2026).
 */
export const BUZZ_POINTS = 3;

// --- Karten-Rätsel (Wunsch des Users, 07.12.2026, statt des Artwork-Rätsels) ---
// Am Fernseher steht eine ganze Karte, ihre Teile werden nacheinander aufgedeckt. Pult und
// Fernseher laufen auf demselben Laptop, die Zeit misst year_quizzes.round.

export const CARD_STEP_MS = 7000;
/** Höchstens so viele Stellen Regeltext werden aufgedeckt, der Rest erst beim Auflösen. */
export const CARD_TEXT_STEPS = 3;

export type CardStepKind =
  'types' | 'mana' | 'pt' | 'subtypes' | 'text' | 'bullet' | 'fulltext' | 'art';
export interface CardStepItem {
  kind: CardStepKind;
  /** Bei 'text' bzw. 'bullet': welche Stelle. */
  index?: number;
}

/**
 * Stichpunkte, was eine Karte macht, für die Karten des festen Quiz 2026 (Wunsch des Users,
 * 09.12.2026): erst die Stichpunkte, dann der ganze Text. Texte in i18n/quiz.ts
 * (`quiz.card.bullet.<karte>.<n>`).
 */
export const CARD_BULLETS: Readonly<Record<string, readonly string[]>> = {
  'Sol Ring': ['solRing.1', 'solRing.2', 'solRing.3'],
  'Swords to Plowshares': ['swords.1', 'swords.2', 'swords.3'],
  Cultivate: ['cultivate.1', 'cultivate.2', 'cultivate.3'],
  'Blasphemous Act': ['blasphemous.1', 'blasphemous.2', 'blasphemous.3'],
  'Rhystic Study': ['rhystic.1', 'rhystic.2', 'rhystic.3'],
  'Toxic Deluge': ['deluge.1', 'deluge.2', 'deluge.3'],
};

/**
 * Reihenfolge des Aufdeckens: Kartentyp, Manakosten, Stärke/Widerstand, erste Textstelle,
 * Untertypen, weitere Textstellen, zuletzt das Artwork. Ältere Quizze (nur Artwork) haben nur den
 * letzten Schritt.
 */
export function cardSteps(face: QuizCardFace | undefined): CardStepItem[] {
  if (!face) return [{ kind: 'art' }];
  const steps: CardStepItem[] = [{ kind: 'types' }];
  if (face.manaCost) steps.push({ kind: 'mana' });
  if (face.power != null && face.toughness != null) steps.push({ kind: 'pt' });
  if (face.bullets?.length) {
    // Stichpunkte, dann der ganze Text (Wunsch des Users, 09.12.2026)
    if (face.subtypes) steps.push({ kind: 'subtypes' });
    face.bullets.forEach((_, index) => steps.push({ kind: 'bullet', index }));
    steps.push({ kind: 'fulltext' });
  } else {
    const texts = Math.min(CARD_TEXT_STEPS, face.text.length);
    if (texts > 0) steps.push({ kind: 'text', index: 0 });
    if (face.subtypes) steps.push({ kind: 'subtypes' });
    for (let i = 1; i < texts; i++) steps.push({ kind: 'text', index: i });
  }
  steps.push({ kind: 'art' });
  return steps;
}

/**
 * Welche Teile aufgedeckt sind (Nummern in cardSteps()). Seit 09.12.2026 gibt der Quizmaster jedes
 * Teil einzeln frei (`round.shown`, Wunsch des Users); ältere Quizze deckten nach Zeit auf.
 */
export function shownCardSteps(
  round: QuizRound | null | undefined,
  now: number,
  total: number,
): number[] {
  if (round?.shown) return round.shown.filter((i) => i < total);
  return Array.from({ length: cardStep(round, now, total) }, (_, i) => i);
}

/** Wie viele Schritte aufgedeckt sind: mit dem Start einer, danach alle CARD_STEP_MS einer mehr. */
export function cardStep(round: QuizRound | null | undefined, now: number, total: number): number {
  if (!round?.startedAt) return 0;
  return Math.min(total, 1 + Math.floor(roundElapsed(round, now) / CARD_STEP_MS));
}

/** Kartendaten, aus denen cardFace() die Rätsel-Teile macht (Nacht-Cache scryfall_cards). */
export interface QuizCardData {
  name: string;
  manaCost?: string | null;
  typeLine?: string | null;
  oracleText?: string | null;
  power?: string | null;
  toughness?: string | null;
  /** Kartenbild des ersten Drucks (Original-Artwork, keine Neuauflage). */
  firstPrintImage?: string | null;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Teile der Vorderseite: Typen und Untertypen getrennt, Regeltext ohne Erinnerungstext in Stellen
 * (Absätze, ein langer einzelner Absatz in Sätze), Kartenname - auch der Kurzname vor dem Komma
 * ("Thalia") - durch "~" ersetzt, sonst stünde die Lösung im Text.
 */
export function cardFace(card: QuizCardData): QuizCardFace {
  const front = (text: string | null | undefined) => (text ?? '').split(' // ')[0].trim();
  const name = front(card.name);
  const [types, subtypes] = front(card.typeLine).split(' — ');
  const manaCost = front(card.manaCost);
  const names = [name];
  const short = name.split(', ')[0];
  if (short !== name && short.length >= 3) names.push(short);
  const namePattern = new RegExp(names.map(escapeRegExp).join('|'), 'g');
  let text = (card.oracleText ?? '')
    .split(' // ')[0]
    .replace(/ ?\([^)]*\)/g, '')
    .replace(namePattern, '~')
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean);
  if (text.length === 1 && text[0].length > 120) {
    text = text[0].split(/(?<=[.!])\s+(?=[A-Z])/);
  }
  const colors = ['W', 'U', 'B', 'R', 'G'].filter((c) => manaCost.includes(c)).join('');
  return {
    manaCost: manaCost || undefined,
    types: types?.trim() ?? '',
    subtypes: subtypes?.trim() || undefined,
    power: card.power ?? undefined,
    toughness: card.toughness ?? undefined,
    text,
    colors,
  };
}

/** Ein Text mit Symbolen ("{T}: Add {G}.") in Text- und Symbolteile für die Anzeige. */
export function textWithSymbols(text: string): { text?: string; symbol?: string }[] {
  return text
    .split(/(\{[^}]+\})/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith('{') && part.endsWith('}') ? { symbol: part.slice(1, -1) } : { text: part },
    );
}

/** Zeitmessung der offenen Karten-Frage (year_quizzes.round), Zeiten in ms nach der Laptop-Uhr. */
export interface QuizRound {
  startedAt: number;
  /** Pausiert, seit jemand gebuzzert hat. */
  pausedAt?: number | null;
  /** Summe aller beendeten Pausen. */
  pausedMs?: number;
  /** Karten-Rätsel: vom Quizmaster freigegebene Teile (Nummern in cardSteps()). */
  shown?: number[];
}

export function roundElapsed(round: QuizRound | null | undefined, now: number): number {
  if (!round?.startedAt) return 0;
  const end = round.pausedAt ?? now;
  return Math.max(0, end - round.startedAt - (round.pausedMs ?? 0));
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
 * Deck → Spieler für das Karten-Rätsel: Decks, die die ausgewählten Spieler im Jahr gespielt
 * haben (Draft zählt wie überall im Quiz nicht).
 */
export function quizDeckOwners(
  allMatches: readonly Match[],
  year: number,
  selected: readonly string[],
): Map<string, string> {
  const sel = new Set(selected);
  const out = new Map<string, string>();
  for (const m of quizMatchesOfYear(allMatches, year).filter(countsForPlayers)) {
    for (const p of m.players) if (sel.has(p.name) && p.deckId) out.set(p.deckId, p.name);
  }
  return out;
}

/** Eine Karte aus deck_cards. */
export interface QuizDeckCard {
  deckId: string;
  card: string;
  typeLine?: string | null;
}

/**
 * Karten fürs Karten-Rätsel: die in den meisten Decks verschiedener Spieler stecken (Wunsch des
 * Users: "bekannte Karten, die wir alle öfter spielen"), Commander eingeschlossen, ohne Länder.
 * Zufällig aus den bekanntesten count × 4 (mindestens 24), damit nicht jedes Jahr Sol Ring kommt.
 */
export function pickQuizCards(
  cards: readonly QuizDeckCard[],
  owners: ReadonlyMap<string, string>,
  count: number,
  random: () => number = Math.random,
): string[] {
  if (count <= 0) return [];
  const byCard = new Map<string, { players: Set<string>; decks: Set<string> }>();
  for (const c of cards) {
    const owner = owners.get(c.deckId);
    if (!owner || (c.typeLine ?? '').includes('Land')) continue;
    const entry = byCard.get(c.card) ?? { players: new Set<string>(), decks: new Set<string>() };
    entry.players.add(owner);
    entry.decks.add(c.deckId);
    byCard.set(c.card, entry);
  }
  const sorted = [...byCard]
    .sort(
      ([a, x], [b, y]) =>
        y.players.size - x.players.size || y.decks.size - x.decks.size || a.localeCompare(b),
    )
    .map(([name]) => name);
  return shuffle(sorted.slice(0, Math.max(24, count * 4)), random).slice(0, count);
}

/** Karten-Rätsel als Fragen; die Teile der Karte stehen nur in den Geheimnissen. */
export function cardRounds(cards: readonly QuizCardData[]): QuizQuestionDraft[] {
  return cards.map((card) => {
    const face = cardFace(card);
    const bullets = CARD_BULLETS[card.name];
    if (bullets) face.bullets = bullets.map((b) => `quiz.card.bullet.${b}`);
    return {
      kind: 'card',
      key: 'quiz.card.question',
      mode: 'artwork' as const,
      options: [],
      correct: 0,
      // Bild des Erstdrucks, wenn beim Anlegen gefunden (cardQuestionsFor())
      secret: { answer: card.name, card: card.name, face, image: card.firstPrintImage },
    };
  });
}

// --- Erste Turnierrunde aus den Pods ---

/** Tischgrößen wie beim Auslosen im Turnier: so wenige Tische wie möglich, gleichmäßig gefüllt. */
export function tableSizesFor(players: number, tableSize: number): number[] {
  if (players <= 0) return [];
  const tables = Math.max(1, Math.ceil(players / tableSize));
  const base = Math.floor(players / tables);
  return Array.from({ length: tables }, (_, t) => base + (t < players % tables ? 1 : 0));
}

/** Schlüssel eines Spieler-Paars, unabhängig von der Reihenfolge. */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

/** Wie oft jedes Paar schon an einem Tisch saß, aus den Tischen der bisherigen Runden. */
export function meetingCounts(tables: readonly (readonly string[])[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const t of tables) {
    for (let i = 0; i < t.length; i++) {
      for (let j = i + 1; j < t.length; j++) {
        const key = pairKey(t[i], t[j]);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  return counts;
}

/** Strafe für eine Tischaufteilung: je Paar am selben Tisch (bisherige Treffen)³. */
function spreadCost(tables: readonly string[][], counts: Map<string, number>): number {
  let cost = 0;
  for (const t of tables) {
    for (let i = 0; i < t.length; i++) {
      for (let j = i + 1; j < t.length; j++) cost += (counts.get(pairKey(t[i], t[j])) ?? 0) ** 3;
    }
  }
  return cost;
}

/**
 * Tische ab Runde 2 des Jahresturniers (Wunsch des User, 07.12.2026): unabhängig von Sieg und
 * Niederlage so, dass sich möglichst wenige wiedersehen. Gesucht wird mit vielen zufälligen
 * Starts und Tauschen zwischen Tischen; die Strafe wächst mit der dritten Potenz der bisherigen
 * Treffen, damit lieber mehrere Paare ein zweites Mal als ein Paar ein drittes Mal
 * zusammensitzen. Bei 12 Spielern an Vierertischen erreicht das die Grenze: in Runde 2 an jedem
 * Tisch genau ein bekanntes Paar, in Runde 3 genau zwei, niemand ein drittes Mal.
 */
export function spreadTables(
  players: readonly string[],
  tableSize: number,
  counts: Map<string, number>,
  random: () => number = Math.random,
  restarts = 200,
): string[][] {
  const sizes = tableSizesFor(players.length, tableSize);
  let best: string[][] = [];
  let bestCost = Infinity;
  for (let r = 0; r < restarts && bestCost > 0; r++) {
    const pool = [...players];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const tables = sizes.map((size) => pool.splice(0, size));
    let cost = spreadCost(tables, counts);
    let improved = true;
    while (improved && cost > 0) {
      improved = false;
      for (let a = 0; a < tables.length; a++) {
        for (let b = a + 1; b < tables.length; b++) {
          for (let i = 0; i < tables[a].length; i++) {
            for (let j = 0; j < tables[b].length; j++) {
              [tables[a][i], tables[b][j]] = [tables[b][j], tables[a][i]];
              const next = spreadCost(tables, counts);
              if (next < cost) {
                cost = next;
                improved = true;
              } else {
                [tables[a][i], tables[b][j]] = [tables[b][j], tables[a][i]];
              }
            }
          }
        }
      }
    }
    if (cost < bestCost) {
      bestCost = cost;
      best = tables.map((t) => [...t]);
    }
  }
  return best;
}

/**
 * Tische der ersten Runde aus den Draft-Pods (Wunsch des Users, 07.12.2026): Volle Tische bleiben
 * innerhalb eines Pods, was übrig bleibt, sitzt gemischt zusammen - bei 2 Pods à 6 also 4 aus
 * Pod 1, 4 aus Pod 2 und 2 + 2 gemischt. Der Quizsieger (`isLead`) sitzt am reinen Tisch seines
 * Pods: sein Pod bekommt den ersten Tisch, er selbst steht dort vorn.
 */
export function podTables<T>(
  pods: readonly (readonly T[])[],
  tableSize: number,
  isLead: (player: T) => boolean = () => false,
  random: () => number = Math.random,
): T[][] {
  const queues = pods.map((pod) => {
    const mixed = shuffle([...pod], random);
    return [...mixed.filter(isLead), ...mixed.filter((p) => !isLead(p))];
  });
  const total = queues.reduce((n, q) => n + q.length, 0);
  const sizes = tableSizesFor(total, tableSize).sort((a, b) => b - a);
  const tables: T[][] = [];
  const mixedSizes: number[] = [];
  for (const size of sizes) {
    const fitting = queues.filter((q) => q.length >= size);
    const queue =
      fitting.find((q) => q.length > 0 && isLead(q[0])) ??
      fitting.sort((a, b) => b.length - a.length)[0];
    if (queue) tables.push(queue.splice(0, size));
    else mixedSizes.push(size);
  }
  // Gemischte Tische: reihum aus dem Pod mit den meisten Übrigen
  for (const size of mixedSizes) {
    const table: T[] = [];
    while (table.length < size) {
      const queue = queues.reduce((a, b) => (b.length > a.length ? b : a));
      if (queue.length === 0) break;
      table.push(queue.shift()!);
    }
    tables.push(table);
  }
  return tables.filter((t) => t.length > 0);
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
