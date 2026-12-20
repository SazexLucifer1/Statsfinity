import type { SpellbookCardFlags, SpellbookTwoCardCombo } from './card-data.service';
// import type { SpellbookBracketTag } from './commander-spellbook.service'; // Spellbook-Zweitmeinung, siehe unten

/**
 * Einstufung eines Commander-Decks in die offiziellen Brackets 1-5 nach dem Update vom 14.12.2026
 * (Exhibition, Battlecruiser, Clash, High-Power, Unlimited). Reine Rechenfunktionen ohne
 * Angular/Netzwerk, damit bracket.spec.ts jede Regel einzeln prüfen kann.
 *
 * Seit 15.12.2026 (Entscheidung des Users) NUR noch die offiziellen Regeln: keine Spellbook-
 * Zweitmeinung, keine Preisschwelle, keine Precon-Sonderregel, kein Tuning und kein Power-Wert.
 * Das Ergebnis ist immer "mindestens Bracket X". Bracket 1 unterscheidet sich von Bracket 2 meist
 * nur durch die Absicht, nicht durch Karten - die Automatik vergibt es deshalb nur auf einem Weg:
 * über ein Flavor-Thema (17.12.2026, Wunsch des Users), siehe FLAVOR_B1_SHARE.
 */

export type BracketLevel = 1 | 2 | 3 | 4 | 5;

/**
 * Anzuzeigende Stufe aus den gespeicherten Werten (Listen ohne geladene Karten). Manuell schlägt
 * Automatik; außerhalb von Commander null, damit kein Abzeichen erscheint.
 */
export function storedDeckBracket(deck: {
  format: string | null;
  bracket: number | null;
  bracketAuto: number | null;
}): { level: number; source: 'manual' | 'auto' } | null {
  if (deck.format !== 'Commander') return null;
  if (deck.bracket != null) return { level: deck.bracket, source: 'manual' };
  return deck.bracketAuto != null ? { level: deck.bracketAuto, source: 'auto' } : null;
}

/**
 * Grenzen des Updates vom 14.12.2026: Bracket 3 bis drei Game Changer und keine Permanent Fast
 * Mana, Bracket 4 bis sechs Game Changer, davon höchstens drei Fast Mana. Darüber Bracket 5.
 */
export const GAME_CHANGER_MAX_B3 = 3;
export const GAME_CHANGER_MAX_B4 = 6;
export const FAST_MANA_MAX_B4 = 3;

/**
 * Bracket 1-3: "Do you intend to take more than one additional turn?" - offizielle Faustregel:
 * höchstens eine Extrazug-Karte je Deck. Ab zwei Karten also Bracket 4 (Entscheidung des Users,
 * 15.12.2026: gezählt wird nur, ob es zwei sind; ob das Deck sie zurückholen kann, nicht).
 */
export const EXTRA_TURN_CARDS_MIN_B4 = 2;

/**
 * Bracket 1 über Flavor (Wunsch des Users, 17.12.2026): Zeigen mindestens 80 % der Nicht-Länder
 * dasselbe Artwork-Tag (art:foot) bzw. Wort im Flavortext (ft:book), gilt das Deck als Bracket 1.
 * Das Thema SCHLÄGT ALLES (Entscheidung des Users) - Game Changer, Combos usw. bleiben aber als
 * Befund stehen, damit der Besitzer sieht, worüber er nachdenken sollte (BracketAnalysis.flavorOverride).
 */
export const FLAVOR_B1_SHARE = 0.8;

/** Gezähltes Flavor-Thema eines Decks. */
export interface BracketFlavor {
  /** Das Scryfall-Glied, z. B. "art:foot". */
  theme: string;
  /** Nicht-Land-Exemplare, die das Thema treffen. */
  matched: number;
  /** Alle Nicht-Land-Exemplare. */
  total: number;
}

/**
 * Zählt ein Flavor-Thema aus. matchedKeys = Schlüssel (BracketCard.key) der Karten, die die
 * Scryfall-Suche getroffen hat. Länder zählen weder oben noch unten mit, Commander schon.
 */
export function countFlavor(
  theme: string,
  cards: BracketCard[],
  matchedKeys: ReadonlySet<string>,
): BracketFlavor {
  let matched = 0;
  let total = 0;
  for (const c of cards) {
    if (c.isLand) continue;
    total += c.quantity;
    if (matchedKeys.has(c.key)) matched += c.quantity;
  }
  return { theme, matched, total };
}

/** Ein von der App gefundenes Flavor-Thema (Artwork-Tag), das der Besitzer übernehmen kann. */
export interface FlavorSuggestion {
  /** Slug des Artwork-Tags, z. B. "barefoot" - wird zu art:barefoot. */
  tag: string;
  matched: number;
  total: number;
}

/**
 * Stammes-Tag? Ein Tag wie "elf" auf einem Elfen-Deck ist kein Flavor-Thema, sondern der
 * Kreaturentyp (gemessen 19.12.2026: "Elven Empire" kam auf 84 % "elf"). Gilt, wenn mindestens die
 * Hälfte der getroffenen Karten ein Wort des Tags als Untertyp tragen (Mehrzahl "elves" → "elf").
 */
function istStammesTag(tag: string, karten: BracketCard[]): boolean {
  const woerter = tag.split('-');
  const formen = new Set(woerter.flatMap((w) => [w, w.replace(/s$/, ''), w.replace(/ves$/, 'f')]));
  let treffer = 0;
  for (const k of karten) {
    const untertypen = (k.typeLine ?? '').toLowerCase().split('—')[1] ?? '';
    if (untertypen.match(/[a-z]+/g)?.some((w) => formen.has(w))) treffer++;
  }
  return treffer * 2 >= karten.length;
}

/**
 * Sucht unter den Artwork-Tags der Nicht-Länder (tagsByKey: Schlüssel wie BracketCard.key, aus
 * dem Nachtlauf, schon ohne Ebenen, Marken & Co.) das Tag mit den meisten Exemplaren und schlägt es
 * vor, wenn es FLAVOR_B1_SHARE erreicht. Stammes-Tags werden übersprungen. Nur ein Vorschlag -
 * zählen tut erst das übernommene Thema (Entscheidung des Users, 19.12.2026).
 */
export function suggestFlavorTag(
  cards: BracketCard[],
  tagsByKey: ReadonlyMap<string, readonly string[]>,
): FlavorSuggestion | null {
  const nichtLaender = cards.filter((c) => !c.isLand);
  const total = nichtLaender.reduce((s, c) => s + c.quantity, 0);
  if (total === 0) return null;

  const jeTag = new Map<string, BracketCard[]>();
  for (const c of nichtLaender) {
    for (const tag of tagsByKey.get(c.key) ?? []) {
      const liste = jeTag.get(tag) ?? [];
      liste.push(c);
      jeTag.set(tag, liste);
    }
  }

  const summe = (karten: BracketCard[]) => karten.reduce((s, c) => s + c.quantity, 0);
  const kandidaten = [...jeTag]
    .map(([tag, karten]) => ({ tag, karten, matched: summe(karten) }))
    .filter((k) => k.matched / total >= FLAVOR_B1_SHARE)
    .sort((a, b) => b.matched - a.matched || a.tag.localeCompare(b.tag));

  const bester = kandidaten.find((k) => !istStammesTag(k.tag, k.karten));
  return bester ? { tag: bester.tag, matched: bester.matched, total } : null;
}

/** Erfüllt das Thema die 80 %? */
export function flavorMakesB1(flavor: BracketFlavor | null | undefined): boolean {
  return !!flavor && flavor.total > 0 && flavor.matched / flavor.total >= FLAVOR_B1_SHARE;
}

/** Welcher Befund die Einstufung getrieben hat - Grundlage der Begründung in der Oberfläche. */
export type BracketReasonKey =
  | 'massLandDenial'
  | 'gameChangerFew'
  | 'gameChangerSome'
  | 'gameChangerMany'
  | 'fastManaFew'
  | 'fastManaMany'
  | 'extraTurns'
  | 'combo'
  | 'flavor'
  | 'nothing';

export interface BracketReason {
  key: BracketReasonKey;
  /** Untergrenze, die dieser Befund für sich genommen erzwingt. */
  minimum: BracketLevel;
  /** Gezählte Karten (Game Changer, Fast Mana, Extrazüge) - steht im Satz der Begründung. */
  count?: number;
  /** Verantwortliche Karten in Anzeigeschreibweise; bei 'nothing' leer. */
  cards: string[];
}

export interface BracketAnalysis {
  bracket: BracketLevel;
  reasons: BracketReason[];
  /**
   * true = das Flavor-Thema hat das Deck auf Bracket 1 gesetzt, obwohl andere Befunde eine höhere
   * Stufe verlangen würden - die Oberfläche zeigt dann einen Hinweis.
   */
  flavorOverride?: boolean;
  /** Das ausgezählte Flavor-Thema, falls eines gesetzt ist (auch unter 80 %). */
  flavor?: BracketFlavor;
}

/** Eine Deck-Karte, so weit die Einstufung sie braucht. */
export interface BracketCard {
  /** Anzeigename, wandert in BracketReason.cards. */
  name: string;
  /** Normalisierter Vorderseiten-Name - Schlüssel für Markierungen und Combos. */
  key: string;
  quantity: number;
  cmc: number;
  gameChanger: boolean;
  /** Game Changer der Kategorie "Permanent Fast Mana" (game_changers.category = 'fast_mana'). */
  fastMana: boolean;
  isCommander: boolean;
  /** Land (zählt beim Flavor-Thema nicht mit). Fehlt es, gilt die Karte als Nicht-Land. */
  isLand?: boolean;
  /** Typzeile - für den Flavor-Vorschlag (Stammes-Tags erkennen). */
  typeLine?: string | null;
}

export interface BracketInput {
  cards: BracketCard[];
  /** Kuratierte Markierungen, Schlüssel wie BracketCard.key. Leer = noch kein Nachtlauf. */
  flags: Map<string, SpellbookCardFlags>;
  /** Zwei-Karten-Combos, bei denen mindestens eine Karte im Deck liegt. */
  combos: SpellbookTwoCardCombo[];
  /** Ausgezähltes Flavor-Thema (countFlavor), null/fehlend = kein Thema. */
  flavor?: BracketFlavor | null;
}

/** Eine im Deck vollständig vorhandene Zwei-Karten-Combo, samt der beiden Karten. */
export interface PresentCombo {
  combo: SpellbookTwoCardCombo;
  cards: BracketCard[];
}

/**
 * Combos, die im Deck vollständig vorhanden sind: beide Karten da, und mustBeCommander-Karten auch
 * als Commander markiert (sonst würde ein Deck für eine Combo bestraft, die es nicht ausführen
 * kann).
 */
export function presentCombos(
  cards: BracketCard[],
  combos: SpellbookTwoCardCombo[],
): PresentCombo[] {
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const gefunden: PresentCombo[] = [];

  for (const combo of combos) {
    const a = byKey.get(combo.cardA);
    const b = byKey.get(combo.cardB);
    if (!a || !b) continue;
    if (combo.aMustBeCommander && !a.isCommander) continue;
    if (combo.bMustBeCommander && !b.isCommander) continue;
    gefunden.push({ combo, cards: [a, b] });
  }

  return gefunden;
}

/**
 * Die offiziellen Regeln als Untergrenze:
 * - Mass Land Denial → B5 (seit dem Update auch in Bracket 4 verboten)
 * - Game Changer: 1-3 → B3, 4-6 → B4, ab 7 → B5
 * - Permanent Fast Mana: 1-3 → B4, ab 4 → B5
 * - ab zwei Extrazug-Karten → B4
 * - jede Zwei-Karten-Combo → B4 ("vor Zug 6" ist entfallen)
 */
export function analyzeBracket(input: BracketInput): BracketAnalysis {
  const reasons: BracketReason[] = [];
  const summe = (karten: BracketCard[]) => karten.reduce((s, c) => s + c.quantity, 0);

  const mld = input.cards.filter((c) => input.flags.get(c.key)?.massLandDenial === true);
  if (mld.length > 0) {
    reasons.push({ key: 'massLandDenial', minimum: 5, cards: mld.map((c) => c.name) });
  }

  const gc = input.cards.filter((c) => c.gameChanger);
  const gcCount = summe(gc);
  if (gcCount > GAME_CHANGER_MAX_B4) {
    reasons.push({
      key: 'gameChangerMany',
      minimum: 5,
      count: gcCount,
      cards: gc.map((c) => c.name),
    });
  } else if (gcCount > GAME_CHANGER_MAX_B3) {
    reasons.push({
      key: 'gameChangerSome',
      minimum: 4,
      count: gcCount,
      cards: gc.map((c) => c.name),
    });
  } else if (gcCount > 0) {
    reasons.push({
      key: 'gameChangerFew',
      minimum: 3,
      count: gcCount,
      cards: gc.map((c) => c.name),
    });
  }

  const fastMana = input.cards.filter((c) => c.fastMana);
  const fastManaCount = summe(fastMana);
  if (fastManaCount > FAST_MANA_MAX_B4) {
    reasons.push({
      key: 'fastManaMany',
      minimum: 5,
      count: fastManaCount,
      cards: fastMana.map((c) => c.name),
    });
  } else if (fastManaCount > 0) {
    reasons.push({
      key: 'fastManaFew',
      minimum: 4,
      count: fastManaCount,
      cards: fastMana.map((c) => c.name),
    });
  }

  const extraTurns = input.cards.filter((c) => input.flags.get(c.key)?.extraTurn === true);
  const extraTurnCount = summe(extraTurns);
  if (extraTurnCount >= EXTRA_TURN_CARDS_MIN_B4) {
    reasons.push({
      key: 'extraTurns',
      minimum: 4,
      count: extraTurnCount,
      cards: extraTurns.map((c) => c.name),
    });
  }

  const combos = presentCombos(input.cards, input.combos);
  if (combos.length > 0) {
    reasons.push({
      key: 'combo',
      minimum: 4,
      cards: combos.map((c) => c.cards.map((k) => k.name).join(' + ')),
    });
  }

  const bracket = reasons.reduce<BracketLevel>((hoechstes, r) => maxLevel(hoechstes, r.minimum), 2);
  const flavor = input.flavor ?? undefined;

  // Flavor schlägt alles (Entscheidung des Users) - die übrigen Befunde bleiben als Warnung stehen.
  if (flavorMakesB1(flavor)) {
    const flavorOverride = reasons.length > 0;
    reasons.unshift({ key: 'flavor', minimum: 1, count: flavor!.matched, cards: [] });
    return { bracket: 1, reasons, flavorOverride, flavor };
  }

  if (reasons.length === 0) reasons.push({ key: 'nothing', minimum: 2, cards: [] });
  return { bracket, reasons, flavor };
}

function maxLevel(a: BracketLevel, b: BracketLevel): BracketLevel {
  return (a > b ? a : b) as BracketLevel;
}

/*
 * --- Spellbook-Zweitmeinung, ausgebaut am 15.12.2026 (Entscheidung des Users) ---
 * Früher Urteil B: Spellbooks bracketTag des ganzen Decks als zweite Untergrenze, gedeckelt auf
 * Bracket 3, und die "Verlässlichkeit" (Abstand zwischen Regeln und Spellbook). Spellbook rechnet
 * nach den alten Regeln; vielleicht später wieder ansehen (siehe CLAUDE.md, "Bracket-Update").
 *
 * export const SPELLBOOK_MAX_ANHEBUNG: BracketLevel = 3;
 *
 * export function spellbookLift(spellbook: BracketLevel | null): BracketLevel | null {
 *   return spellbook === null ? null : (Math.min(spellbook, SPELLBOOK_MAX_ANHEBUNG) as BracketLevel);
 * }
 *
 * export function spellbookVerdict(tag: SpellbookBracketTag | null): BracketLevel | null {
 *   switch (tag) {
 *     case 'R':
 *       return 4;
 *     case 'P':
 *     case 'S':
 *       return 3;
 *     case 'O':
 *     case 'C':
 *     case 'E':
 *       return 2;
 *     default:
 *       return null;
 *   }
 * }
 *
 * In analyzeBracket(): const lift = spellbookLift(spellbookVerdict(input.spellbookTag));
 *                      bracket = lift === null ? bracket : maxLevel(bracket, lift);
 */
