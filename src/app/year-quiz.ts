import { LIVE_TRACKING_START_DATE, Match, MatchPlayer } from './models';
import { countsForPlayers, isImportLossDuplicate } from './match-utils';
import { colorComboName, sortColors } from './color-combo-names';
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
 *
 * Fragen und Antworten werden als Übersetzungs-Schlüssel mit Platzhaltern gespeichert, nicht als
 * fertiger Text - sonst stünde ein Quiz für immer in der Sprache, in der es angelegt wurde.
 */

export type QuizVars = Record<string, string | number>;

/** Eine Antwortmöglichkeit. */
export interface QuizOption {
  /** Fertiger Text (Namen, Zahlen) - gilt, wenn kein `key` gesetzt ist. */
  label: string;
  /** Übersetzungs-Schlüssel (Monat, Siegart, Startplatz …). */
  key?: string;
  vars?: QuizVars;
  /** Kartenname, zu dem ein Bild gezeigt wird (Commander). */
  card?: string;
  /** Deck, dessen Commander-Bild gezeigt wird (das im Deck eingestellte Artwork). */
  deckId?: string;
  /** Aufgelöstes Bild, beim Anlegen eingetragen. */
  image?: string | null;
  /** Farbkombination ("WU", "" = farblos) - Text und Manasymbole kommen daraus. */
  colors?: string;
  /**
   * Gleichstand: weitere Antworten, die genauso richtig sind - angezeigt als eine Antwort
   * ("Sol Ring & Arcane Signet"). Nur im festen Quiz 2026 (year-quiz-plan.ts).
   */
  tied?: QuizOption[];
}

/** Frage, wie die Teilnehmer sie sehen (ohne Lösung). Ältere Quizze haben nur `text` und Strings. */
export interface QuizQuestion {
  text?: string;
  key?: string;
  /** Platzhalter; einer mit Endung "Key" wird vorher selbst übersetzt (conditionKey → condition). */
  vars?: QuizVars;
  /** Bild zur Frage selbst (z. B. der Commander in "Wer spielt X?"). */
  card?: string;
  deckId?: string;
  image?: string | null;
  /**
   * Runde: ohne = Multiple Choice, 'whoami' und 'artwork' sind Buzzer-Runden ohne Antwortknöpfe
   * (Hinweise bzw. Karte stehen nur in den Geheimnissen beim Quizmaster, gezeigt am Fernseher).
   * 'artwork' ist seit 07.12.2026 das Karten-Rätsel (ganze Karte, Teile werden aufgedeckt); der
   * Wert bleibt, weil die Buzzer-Regel in sql/jahresquiz-show-2026-12-04.sql ihn prüft.
   */
  mode?: QuizMode;
  /** Schätzfrage: wer schätzen darf (die Punktgleichen an der Spitze). */
  players?: string[];
  options: (QuizOption | string)[];
}

/**
 * 'estimate' ist die Schätzfrage bei Gleichstand an der Spitze (Wunsch des Users, 07.12.2026):
 * wird erst nach dem Endergebnis angehängt, die Tipps stehen als ganze Euro in `choice`, die
 * Lösung als Zahl in `revealed`. Zählt keine Punkte, entscheidet nur die Reihenfolge.
 */
export type QuizMode = 'whoami' | 'artwork' | 'estimate';

/** Ein Hinweis bei "Wer bin ich" - Übersetzungs-Schlüssel mit Platzhaltern wie die Fragen. */
export interface QuizHint {
  key: string;
  vars?: QuizVars;
}

/**
 * Was nur der Quizmaster (Pult und Fernseher) sehen darf: gespeichert in
 * year_quiz_solutions.secrets, sonst stünde die Lösung im Netzwerkverkehr jedes Handys.
 */
export interface QuizSecret {
  /** Lösung als Text: Name der Person bzw. des Commanders. */
  answer: string;
  hints?: QuizHint[];
  /** Karte des Karten-Rätsels (Bild zum Namen); ältere Quizze: Commander samt Deck. */
  card?: string;
  deckId?: string;
  /**
   * Aufgelöstes Bild, beim Anlegen eingetragen: im Karten-Rätsel die ganze Karte (gezeigt beim
   * Auflösen), in älteren Artwork-Rätseln nur der Bildausschnitt.
   */
  image?: string | null;
  /** Karten-Rätsel: was nach und nach aufgedeckt wird. */
  face?: QuizCardFace;
}

/** Die Teile einer Karte, die im Karten-Rätsel nacheinander aufgedeckt werden. */
export interface QuizCardFace {
  manaCost?: string;
  /** Typen ohne Untertypen ("Legendary Creature"). */
  types: string;
  /** Untertypen ("Elf Druid"), eigener Schritt. */
  subtypes?: string;
  power?: string;
  toughness?: string;
  /** Regeltext in Stellen, der Kartenname ist durch "~" ersetzt. */
  text: string[];
  /** Farben der Karte (Rahmenfarbe), "" = farblos. */
  colors: string;
  /**
   * Stichpunkte, was die Karte macht (Übersetzungs-Schlüssel), vor dem ganzen Regeltext aufgedeckt
   * (Wunsch des Users, 09.12.2026). Ohne Stichpunkte wird der Text stellenweise aufgedeckt.
   */
  bullets?: string[];
}

/** Eine Frage samt Lösung - so baut der Quizmaster sie, gespeichert wird die Lösung getrennt. */
export interface QuizQuestionDraft extends QuizQuestion {
  /** 'custom' oder der Schlüssel des Generators, z. B. 'mostWins' bzw. 'player.bestDeck'. */
  kind: string;
  options: QuizOption[];
  correct: number;
  /** Bei Fragen zu einem Spieler: um wen es geht. */
  player?: string;
  /** Nur Buzzer-Runden: Lösung, Hinweise, Artwork. */
  secret?: QuizSecret;
}

/** Übersetzer mit Platzhaltern, wie I18nService.t(). */
export type QuizTranslate = (key: string, vars?: QuizVars) => string;

function resolveVars(vars: QuizVars | undefined, t: QuizTranslate): QuizVars | undefined {
  if (!vars) return undefined;
  const out: QuizVars = { ...vars };
  for (const [k, v] of Object.entries(vars)) {
    if (typeof v !== 'string') continue;
    if (k.endsWith('Key')) out[k.slice(0, -3)] = t(v);
    // Gleichstand in Hinweisen: mehrere Schlüssel bzw. Farbkombinationen, mit "|" getrennt
    // ("-" = farblos), werden einzeln übersetzt und mit " & " verbunden
    else if (k.endsWith('Keys'))
      out[k.slice(0, -4)] = v
        .split('|')
        .map((x) => t(x))
        .join(' & ');
    else if (k.endsWith('Combos')) {
      out[k.slice(0, -6)] = v
        .split('|')
        .map((c) => colorComboText(c === '-' ? '' : c, t))
        .join(' & ');
    }
  }
  return out;
}

export function questionText(
  q: Pick<QuizQuestion, 'key' | 'vars' | 'text'>,
  t: QuizTranslate,
): string {
  return q.key ? t(q.key, resolveVars(q.vars, t)) : (q.text ?? '');
}

/** Name einer Farbkombination - wie colorComboLabel() in color-combo-names.ts, nur mit t(). */
export function colorComboText(colors: string, t: QuizTranslate): string {
  const list = colors.split('');
  if (list.length === 0) return t('deckView.colorless');
  if (list.length === 1) return t('colorCombo.mono', { color: t(`pip.${list[0]}`) });
  if (list.length >= 5) return t('colorCombo.fiveColor');
  return colorComboName(list) ?? list.map((c) => t(`pip.${c}`)).join(' / ');
}

export function optionText(o: QuizOption | string, t: QuizTranslate): string {
  if (typeof o === 'string') return o;
  if (o.tied?.length) {
    const all = [o, ...o.tied];
    // Plätze in der Zugreihenfolge zusammen nennen: "Platz 1 und 4 in der Zugreihenfolge".
    if (all.every((x) => x.key === 'quiz.seat')) {
      const ns = all.map((x) => String(x.vars?.['n'] ?? x.label));
      const list = ns.slice(0, -1).join(', ') + ` ${t('quiz.and')} ` + ns[ns.length - 1];
      return t('quiz.seats', { list });
    }
    return [o, ...o.tied].map((x) => optionText({ ...x, tied: undefined }, t)).join(' & ');
  }
  if (o.key) return t(o.key, resolveVars(o.vars, t));
  if (o.colors !== undefined) return colorComboText(o.colors, t);
  return o.label;
}

/**
 * Was ein Hinweis bei "Wer bin ich" zusätzlich zum Text zeigt (Wunsch des Users, 09.12.2026):
 * Manasymbole zu genannten Farben bzw. Farbkombinationen (je Gruppe eine Liste) und die
 * Kartenbilder zu genannten Karten. Karten kommen aus `cardList` ("|"-getrennt, Kartennamen
 * enthalten oft Kommas), bei älteren Hinweisen aus dem Commander-Namen.
 */
export function hintExtras(h: { key: string; vars?: QuizVars }): {
  colors: string[][];
  cards: string[];
} {
  const colors: string[][] = [];
  const pip = (v: string) => (v.startsWith('pip.') ? v.slice(4) : null);
  for (const [k, v] of Object.entries(h.vars ?? {})) {
    if (typeof v !== 'string') continue;
    if (k.endsWith('Keys') || k.endsWith('Key')) {
      for (const x of k.endsWith('Keys') ? v.split('|') : [v]) {
        const c = pip(x);
        if (c) colors.push([c]);
      }
    } else if (k.endsWith('Combos')) {
      for (const c of v.split('|')) colors.push(c === '-' || c === '' ? ['C'] : c.split(''));
    }
  }
  const list = h.vars?.['cardList'];
  const commander = h.vars?.['commander'];
  const cards =
    typeof list === 'string' && list
      ? list.split('|')
      : typeof commander === 'string' && commander
        ? commander.split(' & ')
        : [];
  return { colors, cards };
}

/** Manasymbole einer Antwort ("C" für farblos), sonst null. */
export function optionColors(o: QuizOption | string): string[] | null {
  if (typeof o === 'string' || o.colors === undefined || o.tied?.length) return null;
  return o.colors ? o.colors.split('') : ['C'];
}

export function optionImage(o: QuizOption | string): string | null {
  return typeof o === 'string' ? null : (o.image ?? null);
}

export const QUIZ_OPTION_COUNT = 4;
export const QUIZ_DEFAULT_COUNT = 25;

/** Erst ab so vielen Partien ist ein Spieler Thema einer Frage - darunter ist alles Zufall. */
export const QUIZ_MIN_PLAYER_GAMES = 10;
/** Mindestpartien für Winrate-Fragen zu Commandern. */
const MIN_GAMES_FOR_RATE = 5;
/** Mindestpartien eines Decks (Decks dürfen weniger haben als Spieler). */
const MIN_GAMES_FOR_DECK = 3;
/**
 * Mindestzahl Partien mit erfasstem Wert (Siegart, Siegzug, Spieldauer, Rauswürfe, Startplatz,
 * Serien aus live erfassten Partien), bevor eine Frage, ein Hinweis oder ein Award daraus entsteht
 * (Regel des Users, 04.12.2026: "mindestens seit 15 Games ermittelt, sonst komplett weg"). Wird der
 * Wert verwendet, steht dabei, seit wann er erfasst wird (`since`, siehe recordedSince()).
 */
export const QUIZ_MIN_RECORDED = 15;
const MIN_RECORDED = QUIZ_MIN_RECORDED;
/**
 * Draft ist für die Fragen nicht relevant - da spielt niemand sein Deck. Cube zählt seit
 * 08.12.2026 mit (Entscheidung des Users: Cube-Commander sind echte Commander-Partien).
 */
const QUIZ_EXCLUDED_MODES = new Set(['Draft']);

/** Partien eines Jahres, die in die Statistik zählen. */
export function matchesOfYear(matches: readonly Match[], year: number): Match[] {
  return matches.filter(
    (m) => m.countsInGeneralStats !== false && new Date(m.date).getFullYear() === year,
  );
}

/** Partien eines Jahres, aus denen Fragen entstehen: ohne Draft. */
export function quizMatchesOfYear(matches: readonly Match[], year: number): Match[] {
  return matchesOfYear(matches, year).filter((m) => !QUIZ_EXCLUDED_MODES.has(m.mode));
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

/**
 * Seit wann ein Wert erfasst wird: Monat der ersten Partie, die ihn hat ("2026-07"), null ohne.
 * Steht als Platzhalter `since` an Fragen, Hinweisen und Awards - angezeigt über sinceText().
 */
export function recordedSince(
  matches: readonly Match[],
  has: (m: Match) => boolean,
): string | null {
  let first: string | null = null;
  for (const m of matches) if (has(m) && (first === null || m.date < first)) first = m.date;
  return first ? first.slice(0, 7) : null;
}

/** Partien mit mindestens einem eingetragenen Rauswurf. */
export function hasElimination(m: Match): boolean {
  return m.players.some((p) => !!p.eliminatedBy);
}

/** "erfasst seit Juli 2026" zu einem `since`-Wert, leer ohne. */
export function sinceText(vars: QuizVars | undefined, t: QuizTranslate): string {
  const since = vars?.['since'];
  if (typeof since !== 'string' || !/^\d{4}-\d{2}$/.test(since)) return '';
  const [y, mo] = since.split('-');
  return t('quiz.since', { month: t(`quiz.month.${Number(mo)}`), year: y });
}

/** Jahre, in denen es Partien gibt, neuestes zuerst. */
export function quizYears(matches: readonly Match[]): number[] {
  return [...new Set(matches.map((m) => new Date(m.date).getFullYear()))]
    .filter((y) => Number.isFinite(y))
    .sort((a, b) => b - a);
}

/** Partien je Spieler im Jahr (ohne Draft), meiste zuerst. */
export function quizPlayerGames(matches: readonly Match[], year: number): Map<string, number> {
  const games = new Map<string, number>();
  for (const m of quizMatchesOfYear(matches, year).filter(countsForPlayers)) {
    for (const p of m.players) inc(games, p.name);
  }
  return new Map(ranked(games));
}

/** Spieler, die in diesem Jahr mindestens eine Partie haben, meiste Partien zuerst. */
export function playersOfYear(matches: readonly Match[], year: number): string[] {
  return [...quizPlayerGames(matches, year).keys()];
}

export function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Nach Wert absteigend sortierte Einträge. */
export function ranked(map: Map<string, number>): [string, number][] {
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function inc(map: Map<string, number>, key: string, by = 1): void {
  map.set(key, (map.get(key) ?? 0) + by);
}

function only(map: Map<string, number>, keys: ReadonlySet<string>): Map<string, number> {
  return new Map([...map].filter(([k]) => keys.has(k)));
}

/** Wie aus einer Antwort-Bezeichnung eine Option wird (Bild, Übersetzung). */
export type OptionOf = (label: string) => QuizOption;
export const plain: OptionOf = (label) => ({ label });
export const asCard: OptionOf = (label) => ({ label, card: label });

export interface QuestionHead {
  kind: string;
  key: string;
  vars?: QuizVars;
  player?: string;
  card?: string;
  deckId?: string;
}

/**
 * Antwortmöglichkeiten: die richtige plus Ablenker (zuerst die knapp dahinter, dann der Rest),
 * gemischt. null, wenn es keinen eindeutigen Ersten oder keinen einzigen Ablenker gibt.
 */
function choiceQuestion(
  head: QuestionHead,
  list: [string, number][],
  random: () => number,
  pool: readonly string[] = [],
  optionOf: OptionOf = plain,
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
  const labels = shuffle([top[0], ...[...close, ...rest].slice(0, QUIZ_OPTION_COUNT - 1)], random);
  return { ...head, options: labels.map(optionOf), correct: labels.indexOf(top[0]) };
}

/** Zahlenfrage: richtige Zahl plus drei plausible Nachbarn. */
export function numberQuestion(
  head: QuestionHead,
  value: number,
  random: () => number,
  unit = '',
): QuizQuestionDraft {
  const step = Math.max(1, Math.round(value * 0.15));
  const candidates = [-3, -2, -1, 1, 2, 3]
    .map((k) => value + k * step)
    .filter((n) => n > 0 && n !== value && (unit !== ' %' || n <= 100));
  const picks = shuffle(candidates, random).slice(0, QUIZ_OPTION_COUNT - 1);
  const numbers = shuffle([value, ...picks], random);
  return {
    ...head,
    options: numbers.map((n) => ({ label: `${n}${unit}` })),
    correct: numbers.indexOf(value),
  };
}

/** Eine Frage mit fester richtiger Antwort und vorgegebenen Ablenkern. */
export function fixedQuestion(
  head: QuestionHead,
  answer: QuizOption,
  distractors: readonly QuizOption[],
  random: () => number,
): QuizQuestionDraft | null {
  const seen = new Set([answer.key ?? answer.label]);
  const others = distractors.filter((d) => {
    const id = d.key ?? d.label;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (others.length === 0) return null;
  const options = shuffle([answer, ...others.slice(0, QUIZ_OPTION_COUNT - 1)], random);
  return { ...head, options, correct: options.indexOf(answer) };
}

/** Ein Deck (oder ein Commander ohne verknüpftes Deck) eines Spielers. */
interface DeckYear {
  label: string;
  commander: string | null;
  deckId: string | null;
  games: number;
  wins: number;
}

/** Kennzahlen je Spieler über die Partien eines Jahres. */
interface PlayerYear {
  games: number;
  wins: number;
  commanderGames: Map<string, number>;
  /** Deck-Schlüssel (Deck-ID bzw. "cmd:Name") → Deck */
  decks: Map<string, DeckYear>;
}

function deckKeyOf(p: MatchPlayer): string | null {
  return p.deckId ?? (p.commander ? `cmd:${p.commander}` : null);
}

/**
 * Fragen zu den Partien eines Jahres für die ausgewählten Spieler: etwa die Hälfte über die ganze
 * Runde ("Wer hat …"), der Rest je Spieler (bestes Deck, Lieblings-Commander, Nemesis …),
 * reihum verteilt. Jede Frage hat eine eindeutige Antwort - bei Gleichstand entfällt sie.
 *
 * Bewusst NICHT gefragt wird nach der Winrate einer Person: die Jahresrangliste wird erst nach dem
 * Turnier enthüllt. Spieler mit weniger als QUIZ_MIN_PLAYER_GAMES Partien sind kein Thema einer
 * Frage (zu zufällig), Decks dürfen weniger haben. Draft zählt gar nicht.
 */
export function generateYearQuiz(
  allMatches: readonly Match[],
  year: number,
  selected: readonly string[],
  count = QUIZ_DEFAULT_COUNT,
  random: () => number = Math.random,
  minPlayerGames = QUIZ_MIN_PLAYER_GAMES,
  /** Farbidentität je Deck-ID (DeckService.getColorIdentities); ohne gibt es keine Farbfragen. */
  colorsOf: ReadonlyMap<string, readonly string[]> = new Map(),
): QuizQuestionDraft[] {
  const matches = quizMatchesOfYear(allMatches, year);
  const personal = matches.filter(countsForPlayers);
  const games = matches.filter((m) => !isImportLossDuplicate(m));
  const tracked = games.filter((m) => isLiveTracked(m));
  if (games.length === 0 || selected.length === 0) return [];
  const y = { year };
  // Seit wann die erfassten Werte da sind - steht an jeder Frage, die sie benutzt
  const liveSince = recordedSince(tracked, () => true) ?? '';
  const hasCondition = (m: Match) => !!m.winCondition && m.winCondition !== 'other';
  const hasTurn = (m: Match) => typeof m.winTurn === 'number' && m.winTurn > 0;
  const hasDuration = (m: Match) => (durationMinutes(m) ?? 0) > 0;
  const hasSeat = (m: Match) => m.players.some((p) => typeof p.turnOrder === 'number');
  const conditionSince = recordedSince(games, hasCondition) ?? '';
  const turnSince = recordedSince(games, hasTurn) ?? '';
  const durationSince = recordedSince(tracked, hasDuration) ?? '';
  const seatSince = recordedSince(games, hasSeat) ?? '';
  const elimGames = games.filter(hasElimination);
  const elimSince = recordedSince(elimGames, () => true) ?? '';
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
      const key = deckKeyOf(p);
      const label = deckLabel(p);
      if (key && label) {
        const d = s.decks.get(key) ?? {
          label,
          commander: p.commander ?? null,
          deckId: p.deckId ?? null,
          games: 0,
          wins: 0,
        };
        d.games++;
        if (won) d.wins++;
        s.decks.set(key, d);
      }
      stats.set(p.name, s);
    }
  }
  // Nur Spieler mit genug Partien sind Thema einer Frage
  const players = selected.filter((n) => (stats.get(n)?.games ?? 0) >= minPlayerGames);
  const sel = new Set(players);
  if (players.length === 0) return [];
  const metric = (f: (s: PlayerYear) => number) =>
    new Map([...stats].filter(([n]) => sel.has(n)).map(([n, s]) => [n, f(s)] as [string, number]));
  const commanders = ranked(commanderGames).map(([n]) => n);

  // --- Fragen an die ganze Runde ---
  group.push(
    choiceQuestion(
      { kind: 'mostWins', key: 'quiz.q.mostWins', vars: y },
      ranked(metric((s) => s.wins)),
      random,
      players,
    ),
  );
  group.push(
    choiceQuestion(
      { kind: 'mostGames', key: 'quiz.q.mostGames', vars: y },
      ranked(metric((s) => s.games)),
      random,
    ),
  );
  group.push(
    choiceQuestion(
      { kind: 'mostLosses', key: 'quiz.q.mostLosses', vars: y },
      ranked(metric((s) => s.games - s.wins)),
      random,
    ),
  );
  group.push(
    numberQuestion({ kind: 'totalGames', key: 'quiz.q.totalGames', vars: y }, games.length, random),
  );
  if (commanderGames.size >= 4) {
    group.push(
      numberQuestion(
        { kind: 'commanderCount', key: 'quiz.q.commanderCount', vars: y },
        commanderGames.size,
        random,
      ),
    );
  }
  // Verschiedene Decks und Precons (nur verknüpfte Decks zählen)
  const deckIds = new Set<string>();
  const preconIds = new Set<string>();
  for (const m of games) {
    for (const p of m.players) {
      if (!p.deckId) continue;
      deckIds.add(p.deckId);
      if (p.deckIsPrecon) preconIds.add(p.deckId);
    }
  }
  if (deckIds.size >= 4) {
    group.push(
      numberQuestion({ kind: 'deckCount', key: 'quiz.q.deckCount', vars: y }, deckIds.size, random),
    );
  }
  if (preconIds.size >= 2) {
    group.push(
      numberQuestion(
        { kind: 'preconCount', key: 'quiz.q.preconCount', vars: y },
        preconIds.size,
        random,
      ),
    );
  }
  group.push(
    choiceQuestion(
      { kind: 'topCommander', key: 'quiz.q.topCommander', vars: y },
      ranked(commanderGames),
      random,
      [],
      asCard,
    ),
  );
  group.push(
    choiceQuestion(
      { kind: 'topCommanderWins', key: 'quiz.q.topCommanderWins', vars: y },
      ranked(commanderWins),
      random,
      commanders,
      asCard,
    ),
  );
  const commanderRates = new Map(
    [...commanderGames]
      .filter(([, n]) => n >= MIN_GAMES_FOR_RATE)
      .map(([c, n]) => [c, (commanderWins.get(c) ?? 0) / n] as [string, number]),
  );
  group.push(
    choiceQuestion(
      {
        kind: 'bestCommanderRate',
        key: 'quiz.q.bestCommanderRate',
        vars: { year, min: MIN_GAMES_FOR_RATE },
      },
      ranked(commanderRates),
      random,
      [],
      asCard,
    ),
  );
  group.push(
    choiceQuestion(
      { kind: 'mostCommanders', key: 'quiz.q.mostCommanders', vars: y },
      ranked(metric((s) => s.commanderGames.size)),
      random,
    ),
  );

  // Monat - nur live erfasste Partien, die Importe liegen alle auf einem Tag
  if (tracked.length >= MIN_RECORDED) {
    const months = new Map<string, number>();
    for (const m of tracked) inc(months, String(new Date(m.date).getMonth() + 1));
    const first = Math.min(...tracked.map((m) => new Date(m.date).getMonth() + 1));
    const pool = Array.from({ length: 13 - first }, (_, i) => String(first + i));
    group.push(
      choiceQuestion(
        { kind: 'busiestMonth', key: 'quiz.q.busiestMonth', vars: { year, since: liveSince } },
        ranked(months),
        random,
        pool,
        (n) => ({ label: n, key: `quiz.month.${n}` }),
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
  const conditionOption: OptionOf = (k) => ({ label: k, key: `stats.winCondition.${k}` });
  // Erst ab genug erfassten Siegarten - mit einer Handvoll wäre die Antwort Zufall
  if ([...conditions.values()].reduce((a, b) => a + b, 0) >= MIN_RECORDED) {
    group.push(
      choiceQuestion(
        {
          kind: 'topWinCondition',
          key: 'quiz.q.topWinCondition',
          vars: { year, since: conditionSince },
        },
        ranked(conditions),
        random,
        ['combat', 'commander_damage', 'combo', 'poison', 'mill'],
        conditionOption,
      ),
    );
    for (const [cond, by] of conditionWinners) {
      if ([...by.values()].reduce((a, b) => a + b, 0) < 3) continue;
      group.push(
        choiceQuestion(
          {
            kind: `winsBy.${cond}`,
            key: 'quiz.q.winsByCondition',
            vars: { year, conditionKey: `stats.winCondition.${cond}`, since: conditionSince },
          },
          ranked(by),
          random,
          players,
        ),
      );
    }
  }

  // Längste Siegesserie - nur live erfasste Partien in echter Reihenfolge
  const streaks = new Map<string, number>();
  /** Live erfasste Partien je Spieler - eine Siegesserie aus drei Partien sagt nichts. */
  const liveGames = new Map<string, number>();
  const chronological = tracked
    .filter(countsForPlayers)
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const name of players) {
    let streak = 0;
    let best = 0;
    for (const m of chronological) {
      if (!m.players.some((p) => p.name === name)) continue;
      inc(liveGames, name);
      streak = didWin(m, name) ? streak + 1 : 0;
      best = Math.max(best, streak);
    }
    if (best > 0) streaks.set(name, best);
  }
  if (tracked.length >= MIN_RECORDED) {
    group.push(
      choiceQuestion(
        { kind: 'longestStreak', key: 'quiz.q.longestStreak', vars: { year, since: liveSince } },
        ranked(streaks),
        random,
        players,
      ),
    );
  }

  // Rauswürfe
  const elim = eliminationStats(games).filter((s) => sel.has(s.name));
  if (elimGames.length >= MIN_RECORDED && elim.some((s) => s.kills > 0)) {
    const kills = new Map(elim.map((s) => [s.name, s.kills] as [string, number]));
    group.push(
      choiceQuestion(
        { kind: 'mostKills', key: 'quiz.q.mostKills', vars: { year, since: elimSince } },
        ranked(kills),
        random,
        players,
      ),
    );
    const deaths = new Map(elim.map((s) => [s.name, s.deaths] as [string, number]));
    group.push(
      choiceQuestion(
        { kind: 'mostDeaths', key: 'quiz.q.mostDeaths', vars: { year, since: elimSince } },
        ranked(deaths),
        random,
        players,
      ),
    );
  }

  // Längste Partie: erst wer, dann wie lange - zwei getrennte Fragen
  const timed = tracked
    .map((m) => ({ m, minutes: durationMinutes(m) }))
    .filter((x): x is { m: Match; minutes: number } => x.minutes !== null && x.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes);
  if (timed.length >= MIN_RECORDED && timed[0].minutes !== timed[1].minutes) {
    const longest = timed[0];
    const winners = longest.m.players.filter((p) => didWin(longest.m, p.name)).map((p) => p.name);
    if (winners.length === 1 && sel.has(winners[0])) {
      const table = longest.m.players.map((p) => p.name).filter((n) => sel.has(n));
      group.push(
        fixedQuestion(
          { kind: 'longestGame', key: 'quiz.q.longestGame', vars: { year, since: durationSince } },
          plain(winners[0]),
          shuffle([...table, ...players], random).map(plain),
          random,
        ),
      );
    }
    group.push(
      numberQuestion(
        {
          kind: 'longestGameMinutes',
          key: 'quiz.q.longestGameMinutes',
          vars: { year, since: durationSince },
        },
        Math.round(longest.minutes),
        random,
        ' min',
      ),
    );
    const avg = Math.round(timed.reduce((a, x) => a + x.minutes, 0) / timed.length);
    group.push(
      numberQuestion(
        { kind: 'avgDuration', key: 'quiz.q.avgDuration', vars: { year, since: durationSince } },
        avg,
        random,
        ' min',
      ),
    );
    // Kürzeste Partie: ebenfalls erst wer, dann wie lange
    const shortest = timed[timed.length - 1];
    if (shortest.minutes !== timed[timed.length - 2].minutes) {
      const winners = shortest.m.players
        .filter((p) => didWin(shortest.m, p.name))
        .map((p) => p.name);
      if (winners.length === 1 && sel.has(winners[0])) {
        const table = shortest.m.players.map((p) => p.name).filter((n) => sel.has(n));
        group.push(
          fixedQuestion(
            {
              kind: 'shortestGame',
              key: 'quiz.q.shortestGame',
              vars: { year, since: durationSince },
            },
            plain(winners[0]),
            shuffle([...table, ...players], random).map(plain),
            random,
          ),
        );
      }
      group.push(
        numberQuestion(
          {
            kind: 'shortestGameMinutes',
            key: 'quiz.q.shortestGameMinutes',
            vars: { year, since: durationSince },
          },
          Math.max(1, Math.round(shortest.minutes)),
          random,
          ' min',
        ),
      );
    }
  }

  // Schnellster Sieg: wer und in welchem Zug - ebenfalls getrennt
  const fastest = games
    .filter((m) => typeof m.winTurn === 'number' && m.winTurn > 0)
    .sort((a, b) => a.winTurn! - b.winTurn!);
  if (fastest.length >= MIN_RECORDED && fastest[1].winTurn !== fastest[0].winTurn) {
    const m = fastest[0];
    const winners = m.players.filter((p) => didWin(m, p.name)).map((p) => p.name);
    if (winners.length === 1 && sel.has(winners[0])) {
      const table = m.players.map((p) => p.name).filter((n) => sel.has(n));
      group.push(
        fixedQuestion(
          { kind: 'fastestWin', key: 'quiz.q.fastestWin', vars: { year, since: turnSince } },
          plain(winners[0]),
          shuffle([...table, ...players], random).map(plain),
          random,
        ),
      );
    }
    group.push(
      numberQuestion(
        { kind: 'fastestWinTurn', key: 'quiz.q.fastestWinTurn', vars: { year, since: turnSince } },
        m.winTurn!,
        random,
      ),
    );
  }
  const turns = games
    .map((m) => m.winTurn)
    .filter((n): n is number => typeof n === 'number' && n > 0);
  if (turns.length >= MIN_RECORDED) {
    const avg = Math.round(turns.reduce((a, b) => a + b, 0) / turns.length);
    group.push(
      numberQuestion(
        { kind: 'avgWinTurn', key: 'quiz.q.avgWinTurn', vars: { year, since: turnSince } },
        avg,
        random,
      ),
    );
  }

  // --- Farben (nur Partien mit verknüpftem Deck, dessen Farben wir kennen) ---
  const comboGames = new Map<string, number>();
  const comboWins = new Map<string, number>();
  const colorGames = new Map<string, number>();
  const playerCombos = new Map<string, Map<string, number>>();
  for (const m of personal) {
    for (const p of m.players) {
      const identity = p.deckId ? colorsOf.get(p.deckId) : undefined;
      if (!identity) continue;
      const key = sortColors(identity.filter((c) => 'WUBRG'.includes(c))).join('');
      inc(comboGames, key);
      if (didWin(m, p.name)) inc(comboWins, key);
      for (const c of key.split('')) inc(colorGames, c);
      if (sel.has(p.name)) {
        const mine = playerCombos.get(p.name) ?? new Map<string, number>();
        inc(mine, key);
        playerCombos.set(p.name, mine);
      }
    }
  }
  const comboOption: OptionOf = (key) => ({ label: key, colors: key });
  const allCombos = ranked(comboGames).map(([k]) => k);
  if ([...comboGames.values()].reduce((a, b) => a + b, 0) >= 10) {
    group.push(
      choiceQuestion(
        { kind: 'topColorCombo', key: 'quiz.q.topColorCombo', vars: y },
        ranked(comboGames),
        random,
        [],
        comboOption,
      ),
    );
    const comboRates = new Map(
      [...comboGames]
        .filter(([, n]) => n >= MIN_GAMES_FOR_RATE)
        .map(([k, n]) => [k, (comboWins.get(k) ?? 0) / n] as [string, number]),
    );
    group.push(
      choiceQuestion(
        {
          kind: 'bestColorCombo',
          key: 'quiz.q.bestColorCombo',
          vars: { year, min: MIN_GAMES_FOR_RATE },
        },
        ranked(comboRates),
        random,
        [],
        comboOption,
      ),
    );
    group.push(
      choiceQuestion(
        { kind: 'topColor', key: 'quiz.q.topColor', vars: y },
        ranked(colorGames),
        random,
        ['W', 'U', 'B', 'R', 'G'],
        (c) => ({ label: c, key: `pip.${c}`, colors: c }),
      ),
    );
  }

  // Zugreihenfolge: wie oft gewinnt, wer anfängt?
  const seatStats = turnOrderStats(games);
  const firstSeat = seatStats.find((s) => s.seat === 1);
  const seatGames = games.filter(hasSeat).length;
  if (firstSeat && seatGames >= MIN_RECORDED && firstSeat.games >= 10) {
    group.push(
      numberQuestion(
        {
          kind: 'firstSeatWinRate',
          key: 'quiz.q.firstSeatWinRate',
          vars: { year, since: seatSince },
        },
        Math.round(firstSeat.winRate),
        random,
        ' %',
      ),
    );
  }

  // Wie viele Partien gingen auf die häufigste echte Siegart?
  const topCondition = ranked(conditions)[0];
  if (topCondition && [...conditions.values()].reduce((a, b) => a + b, 0) >= MIN_RECORDED) {
    group.push(
      numberQuestion(
        {
          kind: 'conditionCount',
          key: 'quiz.q.conditionCount',
          vars: {
            year,
            conditionKey: `stats.winCondition.${topCondition[0]}`,
            since: conditionSince,
          },
        },
        topCondition[1],
        random,
      ),
    );
  }

  // Startplatz mit der besten Winrate
  const seats = seatStats.filter((s) => s.seat <= 4 && s.games >= 5);
  if (seatGames >= MIN_RECORDED && seats.length >= 3) {
    const list = seats
      .map((s) => [String(s.seat), s.winRate] as [string, number])
      .sort((a, b) => b[1] - a[1]);
    group.push(
      choiceQuestion(
        { kind: 'bestSeat', key: 'quiz.q.bestSeat', vars: { year, since: seatSince } },
        list,
        random,
        [],
        (n) => ({ label: n, key: 'quiz.seat', vars: { n } }),
      ),
    );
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
    const even: QuizOption = { label: '=', key: 'quiz.even' };
    const answer = e.a === e.b ? even : plain(e.a > e.b ? a : b);
    group.push(
      fixedQuestion(
        { kind: 'rivals', key: 'quiz.q.rivals', vars: { a, b, n: e.games } },
        answer,
        [plain(a), plain(b), even],
        random,
      ),
    );
  }

  // --- Fragen zu einzelnen Spielern (nie nach ihrer Winrate - die kommt erst nach dem Turnier) ---
  const deckOption =
    (decks: readonly DeckYear[]): OptionOf =>
    (label) => {
      const d = decks.find((x) => x.label === label);
      return { label, card: d?.commander ?? undefined, deckId: d?.deckId ?? undefined };
    };
  // Daten für die Spielerfragen
  const elimByName = new Map(eliminationStats(games).map((e) => [e.name, e] as const));
  const playerConditions = new Map<string, Map<string, number>>();
  const playerFastest = new Map<string, number[]>();
  for (const m of games) {
    for (const p of m.players) {
      if (!sel.has(p.name) || !didWin(m, p.name)) continue;
      if (m.winCondition && m.winCondition !== 'other') {
        const c = playerConditions.get(p.name) ?? new Map<string, number>();
        inc(c, m.winCondition);
        playerConditions.set(p.name, c);
      }
      if (typeof m.winTurn === 'number' && m.winTurn > 0) {
        playerFastest.set(p.name, [...(playerFastest.get(p.name) ?? []), m.winTurn]);
      }
    }
  }
  const perPlayer = new Map<string, QuizQuestionDraft[]>();
  for (const name of players) {
    const s = stats.get(name)!;
    const list: (QuizQuestionDraft | null)[] = [];
    const v = { year, name };
    const others = players.filter((n) => n !== name);
    if (s.commanderGames.size >= 2) {
      list.push(
        choiceQuestion(
          { kind: 'player.topCommander', key: 'quiz.q.playerTopCommander', vars: v, player: name },
          ranked(s.commanderGames),
          random,
          commanders,
          asCard,
        ),
      );
    }
    const decks = [...s.decks.values()];
    const playable = decks.filter((d) => d.games >= MIN_GAMES_FOR_DECK);
    if (playable.length >= 2) {
      list.push(
        choiceQuestion(
          {
            kind: 'player.bestDeck',
            key: 'quiz.q.playerBestDeck',
            vars: { ...v, min: MIN_GAMES_FOR_DECK },
            player: name,
          },
          ranked(new Map(playable.map((d) => [d.label, d.wins / d.games] as [string, number]))),
          random,
          decks.map((d) => d.label),
          deckOption(decks),
        ),
      );
      list.push(
        choiceQuestion(
          { kind: 'player.deckWins', key: 'quiz.q.playerDeckWins', vars: v, player: name },
          ranked(new Map(decks.map((d) => [d.label, d.wins] as [string, number]))),
          random,
          [],
          deckOption(decks),
        ),
      );
    }
    // Winrate eines Decks (nicht der Person) - das meistgespielte mit genug Partien
    const main = [...playable].sort((a, b) => b.games - a.games)[0];
    if (main && main.games >= 5) {
      list.push(
        numberQuestion(
          {
            kind: 'player.deckWinRate',
            key: 'quiz.q.playerDeckWinRate',
            vars: { ...v, deck: main.label },
            player: name,
            card: main.commander ?? undefined,
            deckId: main.deckId ?? undefined,
          },
          Math.round((main.wins / main.games) * 100),
          random,
          ' %',
        ),
      );
    }
    const opponents = opponentStats(personal, name).filter(
      (o) => o.games >= OPPONENT_MIN_GAMES && sel.has(o.name),
    );
    const lostTo = new Map(opponents.map((o) => [o.name, o.lostTo / o.games] as [string, number]));
    list.push(
      choiceQuestion(
        { kind: 'player.nemesis', key: 'quiz.q.playerNemesis', vars: v, player: name },
        ranked(lostTo),
        random,
        others,
      ),
    );
    const beat = new Map(
      opponents
        .filter((o) => o.beat > 0)
        .map((o) => [o.name, o.beat / o.games] as [string, number]),
    );
    list.push(
      choiceQuestion(
        { kind: 'player.victim', key: 'quiz.q.playerVictim', vars: v, player: name },
        ranked(beat),
        random,
        others,
      ),
    );
    const combos = playerCombos.get(name);
    if (combos && combos.size >= 2) {
      list.push(
        choiceQuestion(
          {
            kind: 'player.topColorCombo',
            key: 'quiz.q.playerTopColorCombo',
            vars: v,
            player: name,
          },
          ranked(combos),
          random,
          allCombos,
          comboOption,
        ),
      );
    }
    list.push(
      numberQuestion(
        { kind: 'player.games', key: 'quiz.q.playerGames', vars: v, player: name },
        s.games,
        random,
      ),
    );
    // Meistgespieltes Deck und Zahl der Decks
    if (decks.length >= 2) {
      list.push(
        choiceQuestion(
          { kind: 'player.topDeck', key: 'quiz.q.playerTopDeck', vars: v, player: name },
          ranked(new Map(decks.map((d) => [d.label, d.games] as [string, number]))),
          random,
          [],
          deckOption(decks),
        ),
      );
      list.push(
        numberQuestion(
          { kind: 'player.deckCount', key: 'quiz.q.playerDeckCount', vars: v, player: name },
          decks.length,
          random,
        ),
      );
    }
    // Lieblingsfarbe (einzelne Farbe)
    if (combos) {
      const single = new Map<string, number>();
      for (const [key, n] of combos) for (const c of key.split('')) inc(single, c, n);
      list.push(
        choiceQuestion(
          { kind: 'player.topColor', key: 'quiz.q.playerTopColor', vars: v, player: name },
          ranked(single),
          random,
          ['W', 'U', 'B', 'R', 'G'],
          (c) => ({ label: c, key: `pip.${c}`, colors: c }),
        ),
      );
    }
    // Wie gewinnt X am liebsten?
    const conds = playerConditions.get(name);
    if (
      conds &&
      [...conditions.values()].reduce((a, b) => a + b, 0) >= MIN_RECORDED &&
      [...conds.values()].reduce((a, b) => a + b, 0) >= 4
    ) {
      list.push(
        choiceQuestion(
          {
            kind: 'player.winCondition',
            key: 'quiz.q.playerWinCondition',
            vars: { ...v, since: conditionSince },
            player: name,
          },
          ranked(conds),
          random,
          ['combat', 'commander_damage', 'combo', 'effect_damage', 'poison'],
          conditionOption,
        ),
      );
    }
    // Rauswürfe: wen X am häufigsten rauswirft, wer X am häufigsten rauswirft
    const elimStat = elimByName.get(name);
    if (elimStat && elimGames.length >= MIN_RECORDED) {
      const victims = elimStat.victims.filter((x) => sel.has(x.name));
      if (victims.reduce((a, x) => a + x.count, 0) >= 3) {
        list.push(
          choiceQuestion(
            {
              kind: 'player.knocksOut',
              key: 'quiz.q.playerKnocksOut',
              vars: { ...v, since: elimSince },
              player: name,
            },
            victims.map((x) => [x.name, x.count] as [string, number]),
            random,
            others,
          ),
        );
      }
      const killers = elimStat.killers.filter((x) => sel.has(x.name) && x.name !== name);
      if (killers.reduce((a, x) => a + x.count, 0) >= 3) {
        list.push(
          choiceQuestion(
            {
              kind: 'player.knockedOutBy',
              key: 'quiz.q.playerKnockedOutBy',
              vars: { ...v, since: elimSince },
              player: name,
            },
            killers.map((x) => [x.name, x.count] as [string, number]),
            random,
            others,
          ),
        );
      }
    }
    // Schnellster Sieg und längste Siegesserie von X
    const turnsOf = playerFastest.get(name) ?? [];
    if (games.filter(hasTurn).length >= MIN_RECORDED && turnsOf.length >= 5) {
      list.push(
        numberQuestion(
          {
            kind: 'player.fastestWin',
            key: 'quiz.q.playerFastestWin',
            vars: { ...v, since: turnSince },
            player: name,
          },
          Math.min(...turnsOf),
          random,
        ),
      );
    }
    const streak = streaks.get(name);
    if (streak && streak >= 2 && (liveGames.get(name) ?? 0) >= MIN_RECORDED) {
      list.push(
        numberQuestion(
          {
            kind: 'player.streak',
            key: 'quiz.q.playerStreak',
            vars: { ...v, since: liveSince },
            player: name,
          },
          streak,
          random,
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
      {
        kind: 'player.whoPlays',
        key: 'quiz.q.whoPlays',
        vars: { year, commander: cmd },
        player: owner,
        card: cmd,
      },
      list,
      random,
      players,
    );
    if (q) perPlayer.get(owner)?.push(q);
  }

  // --- Vergleich mit dem Vorjahr (Wunsch des Users: 1-2 Fragen) ---
  const prevYear = year - 1;
  const prevMatches = quizMatchesOfYear(allMatches, prevYear);
  const prevGames = prevMatches.filter((m) => !isImportLossDuplicate(m));
  if (prevGames.length >= 10) {
    group.push(
      numberQuestion(
        {
          kind: 'compare.games',
          key: 'quiz.q.compareGames',
          vars: { year, prev: prevYear, n: prevGames.length },
        },
        games.length,
        random,
      ),
    );
    const prevWins = new Map<string, number>();
    const prevCommanders = new Map<string, number>();
    for (const m of prevMatches.filter(countsForPlayers)) {
      for (const p of m.players) {
        if (didWin(m, p.name)) inc(prevWins, p.name);
        if (p.commander) inc(prevCommanders, p.commander);
      }
    }
    const gain = new Map(
      players
        .filter((n) => prevWins.has(n))
        .map((n) => [n, (stats.get(n)?.wins ?? 0) - (prevWins.get(n) ?? 0)] as [string, number]),
    );
    group.push(
      choiceQuestion(
        { kind: 'compare.winsGain', key: 'quiz.q.compareWinsGain', vars: { year, prev: prevYear } },
        ranked(gain),
        random,
        players,
      ),
    );
    // Echter Vergleich: welcher Commander kam 2026 gegenüber dem Vorjahr am meisten dazu?
    // (Eine reine Vorjahresfrage wollte der User nicht - nur, was sich geändert hat.)
    const rising = new Map(
      [...commanderGames]
        .map(([c, n]) => [c, n - (prevCommanders.get(c) ?? 0)] as [string, number])
        .filter(([, d]) => d > 0),
    );
    group.push(
      choiceQuestion(
        {
          kind: 'compare.risingCommander',
          key: 'quiz.q.compareRisingCommander',
          vars: { year, prev: prevYear },
        },
        ranked(rising),
        random,
        commanders,
        asCard,
      ),
    );
  }

  // --- Auswahl: ¼ bis ½ Runde, Rest reihum je Spieler ---
  const valid = group.filter((q): q is QuizQuestionDraft => q !== null && q.options.length >= 2);
  // Bis zu zwei Vorjahres-Vergleiche immer vorn; mit dem Partien-Vergleich entfällt die reine
  // Partienzahl (sonst zweimal dieselbe Zahl).
  const compare = shuffle(
    valid.filter((q) => q.kind.startsWith('compare.')),
    random,
  ).slice(0, 2);
  const hasGameCompare = compare.some((q) => q.kind === 'compare.games');
  const rest = valid.filter(
    (q) => !q.kind.startsWith('compare.') && !(hasGameCompare && q.kind === 'totalGames'),
  );
  const first = ['mostWins', 'totalGames', 'topCommander', 'longestStreak'];
  const groupPool = [
    ...compare,
    ...rest.filter((q) => first.includes(q.kind)),
    ...shuffle(
      rest.filter((q) => !first.includes(q.kind)),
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
  // Wunsch des Users: ein Viertel bis die Hälfte über die Runde (Ziel gut ein Drittel), der Rest
  // reihum gleichmäßig auf die Spieler. Fehlen Spielerfragen, füllt die Runde auf.
  const groupTarget = Math.min(
    Math.floor(count / 2),
    Math.max(Math.ceil(count / 4), Math.round(count * 0.35)),
  );
  // Wunsch des Users: nicht ständig derselbe Name als richtige Antwort. Jede Person höchstens
  // `cap`-mal (bei 12 Spielern und 30 Fragen: 2).
  const names = new Set(selected);
  const cap = Math.max(2, Math.ceil(count / (Math.max(1, players.length) * 1.5)));
  const answerCount = new Map<string, number>();
  const fits = (q: QuizQuestionDraft): boolean => {
    const a = q.options[q.correct]?.label;
    return !a || !names.has(a) || (answerCount.get(a) ?? 0) < cap;
  };
  const pick = (pool: QuizQuestionDraft[], want: number, into: QuizQuestionDraft[]): void => {
    while (into.length < want && pool.length > 0) {
      const q = pool.shift()!;
      if (!fits(q)) continue;
      const a = q.options[q.correct]?.label;
      if (a && names.has(a)) inc(answerCount, a);
      into.push(q);
    }
  };
  const groupLeft = [...groupPool];
  const playerLeft = [...playerQueue];
  const groupPick: QuizQuestionDraft[] = [];
  const playerPick: QuizQuestionDraft[] = [];
  pick(groupLeft, groupTarget, groupPick);
  pick(playerLeft, count - groupPick.length, playerPick);
  // Reichen die Spielerfragen nicht, füllt die Runde auf
  pick(groupLeft, count - playerPick.length, groupPick);
  // Gleichmäßig mischen: Rundenfragen im passenden Abstand zwischen die Spielerfragen
  const out: QuizQuestionDraft[] = [];
  const g = [...groupPick];
  const p = [...playerPick];
  const total = Math.min(count, g.length + p.length);
  const share = total > 0 ? g.length / total : 0;
  let taken = 0;
  while (out.length < total) {
    const wantGroup = g.length > 0 && (p.length === 0 || taken < share * (out.length + 1));
    if (wantGroup) {
      out.push(g.shift()!);
      taken++;
    } else {
      out.push(p.shift()!);
    }
  }
  return out;
}

/**
 * Punkte je Teilnehmer. Multiple Choice: einer je richtiger Antwort einer aufgelösten Frage
 * (unbekannte Lösungen = null zählen nicht, Buzzer-Fragen haben keine Antworten). Buzzer-Runden:
 * die Punkte, die der Quizmaster beim Urteil an den Buzz geschrieben hat - beim "Richtig"
 * BUZZ_POINTS, beim "Falsch" -BUZZ_PENALTY (ältere Quizze: null, zählt nicht).
 * Steht ein zweites Mal in SQL (year_quiz_points() in sql/jahresquiz-show-2026-12-04.sql) -
 * wer die Regel ändert, ändert beide.
 */
export function quizScores(
  participants: readonly string[],
  answers: readonly { participant: string; questionIndex: number; choice: number }[],
  solutions: readonly (number | null)[],
  buzzes: readonly { participant: string; verdict: boolean | null; points: number | null }[] = [],
  questions: readonly Pick<QuizQuestion, 'mode'>[] = [],
): Map<string, number> {
  const scores = new Map(participants.map((p) => [p, 0] as [string, number]));
  for (const a of answers) {
    if (!scores.has(a.participant) || questions[a.questionIndex]?.mode) continue;
    const correct = solutions[a.questionIndex];
    if (correct !== null && correct !== undefined && correct === a.choice)
      inc(scores, a.participant);
  }
  for (const b of buzzes) {
    if (b.verdict !== null && scores.has(b.participant)) inc(scores, b.participant, b.points ?? 0);
  }
  return scores;
}

export interface QuizRank {
  name: string;
  points: number;
  /** Platz, gleiche Punkte = gleicher Platz. */
  place: number;
}

/** `first`: Sieger der Schätzfrage - steht vor den Punktgleichen und allein auf Platz 1. */
export function quizRanking(scores: Map<string, number>, first: string | null = null): QuizRank[] {
  const list = ranked(scores);
  const at = first ? list.findIndex(([name]) => name === first) : -1;
  if (at > 0 && list[at][1] === list[0][1]) list.unshift(...list.splice(at, 1));
  const out: QuizRank[] = [];
  list.forEach(([name, points], i) => {
    const same = i > 0 && list[i - 1][1] === points && list[i - 1][0] !== first;
    const place = same ? out[i - 1].place : i + 1;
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
  return standingsOf(matchesOfYear(matches, year), minGames);
}

/**
 * Rangliste über schon ausgewählte Partien (Siegerehrung: die Partien des Statistik-Jahres, wie
 * der Statistik-Tab - Wunsch des Users, 14.12.2026, vorher zählte hier das Kalenderjahr).
 */
export function standingsOf(matches: readonly Match[], minGames = 10): YearStanding[] {
  const games = new Map<string, number>();
  const wins = new Map<string, number>();
  for (const m of matches.filter((m) => m.countsInGeneralStats !== false && countsForPlayers(m))) {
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
