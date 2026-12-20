import { DeckFormat } from './models';

/**
 * Bauregeln je Format, neben der Bannliste (BanlistService): wie viele Karten ein Deck haben muss
 * und wie oft dieselbe Karte darin liegen darf. Gezählt wird das Hauptdeck, also ohne Maybeboard
 * und Marken; der Commander zählt mit (100 heißt 99 + Commander).
 *
 * Die Zahlen stehen NUR hier. Die SQL-Funktion deck_rule_facts() (sql/deck-regeln-2026-09-23.sql)
 * liefert bloß die Fakten (Kartenzahl, mehrfach vorhandene Karten samt Ausnahme), geurteilt wird
 * im Client - sonst stünden die Grenzen zweimal und liefen auseinander.
 */
export interface FormatRegel {
  min: number;
  /** null = keine Obergrenze. */
  max: number | null;
  /** Höchstzahl gleichnamiger Karten (1 = Singleton). */
  maxKopien: number;
}

export const FORMAT_REGELN: Record<DeckFormat, FormatRegel> = {
  Standard: { min: 60, max: null, maxKopien: 4 },
  Pioneer: { min: 60, max: null, maxKopien: 4 },
  Modern: { min: 60, max: null, maxKopien: 4 },
  Legacy: { min: 60, max: null, maxKopien: 4 },
  Vintage: { min: 60, max: null, maxKopien: 4 },
  Pauper: { min: 60, max: null, maxKopien: 4 },
  Explorer: { min: 60, max: null, maxKopien: 4 },
  Timeless: { min: 60, max: null, maxKopien: 4 },
  Alchemy: { min: 60, max: null, maxKopien: 4 },
  Commander: { min: 100, max: 100, maxKopien: 1 },
  'Pauper Commander': { min: 100, max: 100, maxKopien: 1 },
  Brawl: { min: 60, max: 60, maxKopien: 1 },
  'Historic Brawl': { min: 100, max: 100, maxKopien: 1 },
};

/**
 * Eigene Kopien-Grenze einer Karte, unabhängig vom Format: null = beliebig viele (Standardländer,
 * „A deck can have any number of cards named …" wie Relentless Rats), eine Zahl für „up to seven/
 * nine" (Seven Dwarves, Nazgûl), undefined = es gilt die Grenze des Formats.
 *
 * Dieselbe Erkennung steht in deck_rule_facts() - wer eine ändert, ändert beide.
 */
export function eigeneKopienGrenze(
  typeLine: string | null | undefined,
  oracleText: string | null | undefined,
): number | null | undefined {
  if ((typeLine ?? '').startsWith('Basic')) return null;
  const text = (oracleText ?? '').toLowerCase();
  if (text.includes('a deck can have any number of cards named')) return null;
  if (text.includes('a deck can have up to seven cards named')) return 7;
  if (text.includes('a deck can have up to nine cards named')) return 9;
  return undefined;
}

/** Regel eines Formats; undefined für Decks ohne oder mit unbekanntem Format - die prüft niemand. */
export function regelFuer(format: string | null | undefined): FormatRegel | undefined {
  return format ? FORMAT_REGELN[format as DeckFormat] : undefined;
}

export type KartenzahlFehler = { art: 'min' | 'max' | 'genau'; soll: number; ist: number };

/** Verstoß gegen die Kartenzahl des Formats, oder null. */
export function kartenzahlFehler(format: string | null, anzahl: number): KartenzahlFehler | null {
  const regel = regelFuer(format);
  if (!regel) return null;
  if (regel.max !== null && regel.min === regel.max) {
    return anzahl === regel.min ? null : { art: 'genau', soll: regel.min, ist: anzahl };
  }
  if (anzahl < regel.min) return { art: 'min', soll: regel.min, ist: anzahl };
  if (regel.max !== null && anzahl > regel.max) return { art: 'max', soll: regel.max, ist: anzahl };
  return null;
}

/** Ob eine Karte mit dieser Menge die Kopien-Grenze des Formats überschreitet. */
export function zuVieleKopien(
  format: string | null,
  menge: number,
  grenze: number | null | undefined,
): boolean {
  const regel = regelFuer(format);
  if (!regel || grenze === null) return false;
  return menge > (grenze ?? regel.maxKopien);
}

// --- Companion ---

/** Was die Companion-Prüfung von einer Karte des Startdecks braucht. */
export interface CompanionKarte {
  name: string;
  quantity: number;
  typeLine?: string | null;
  manaCost?: string | null;
  cmc?: number | null;
  oracleText?: string | null;
}

/**
 * Ergebnis der Companion-Prüfung: `karten` = Karten des Startdecks, die die Bedingung verletzen;
 * `mindestKarten` nur bei Yorion (Startdeck braucht 20 Karten mehr als das Minimum).
 */
export interface CompanionVerstoss {
  karten: string[];
  mindestKarten?: number;
}

/** Vorderseite einer Typzeile bzw. Manakosten ("A // B" -> "A"). */
function vorne(text: string | null | undefined): string {
  return (text ?? '').split(' // ')[0];
}

const PERMANENT_TYPEN = /\b(Creature|Artifact|Enchantment|Planeswalker|Land|Battle)\b/;
const KARTENTYPEN = [
  'Artifact',
  'Battle',
  'Creature',
  'Enchantment',
  'Instant',
  'Kindred',
  'Tribal',
  'Planeswalker',
  'Sorcery',
] as const;

function istLand(k: CompanionKarte): boolean {
  return /\bLand\b/.test(vorne(k.typeLine));
}

function istPermanent(k: CompanionKarte): boolean {
  return PERMANENT_TYPEN.test(vorne(k.typeLine));
}

function nichtLaender(karten: CompanionKarte[]): CompanionKarte[] {
  return karten.filter((k) => !istLand(k));
}

/** Ob in einer Manakosten-Angabe ein Symbol mehrfach vorkommt ({R}{R}, {X}{X}, {R/G}{R/G}). */
function doppeltesSymbol(manaCost: string | null | undefined): boolean {
  // Jede Seite einer Doppelkarte hat ihre eigenen Kosten.
  for (const seite of (manaCost ?? '').split(' // ')) {
    const gesehen = new Set<string>();
    for (const m of seite.matchAll(/\{([^}]+)\}/g)) {
      const symbol = m[1].toUpperCase();
      // Generische Zahlen sind ein Symbol ({3}), gleiche Zahlen zweimal gibt es nicht.
      if (gesehen.has(symbol)) return true;
      gesehen.add(symbol);
    }
  }
  return false;
}

/**
 * Ob eine Karte eine aktivierte Fähigkeit hat (Zirda). Näherung aus dem Regeltext: eine Zeile mit
 * „Kosten: Wirkung“ außerhalb von Anführungszeichen (auch Mana-Fähigkeiten in Klammern wie bei
 * Standardländern) oder ein Schlüsselwort, das eine aktivierte Fähigkeit ist.
 */
function hatAktivierteFaehigkeit(oracleText: string | null | undefined): boolean {
  const text = (oracleText ?? '').replace(/"[^"]*"/g, '').replace(/“[^”]*”/g, '');
  if (/:/.test(text)) return true;
  return /\b(Equip|Cycling|Crew|Ninjutsu|Unearth|Level up|Outlast|Scavenge|Embalm|Eternalize|Transmute|Channel|Reconfigure|Fortify|Boast|Exhaust|Bloodrush|Forecast|Reinforce|Transfigure|Encore|Craft|Station)\b/i.test(
    text,
  );
}

const KAHEERA_TYPEN = ['Cat', 'Elemental', 'Nightmare', 'Dinosaur', 'Beast'];

/**
 * Companion-Bedingungen der zehn Companions aus Ikoria, Schlüssel = Kartenname klein. Jede
 * Funktion liefert die Karten des Startdecks, die die Bedingung verletzen.
 */
const COMPANION_REGELN: Record<
  string,
  (karten: CompanionKarte[], format: string | null) => CompanionVerstoss
> = {
  // Jede bleibende Karte im Startdeck hat Manawert 2 oder weniger.
  'lurrus of the dream-den': (karten) => ({
    karten: karten.filter((k) => istPermanent(k) && (k.cmc ?? 0) > 2).map((k) => k.name),
  }),
  // Jede Kreaturenkarte ist Katze, Elementarwesen, Albtraum, Dinosaurier oder Bestie.
  'kaheera, the orphanguard': (karten) => ({
    karten: karten
      .filter((k) => /\bCreature\b/.test(vorne(k.typeLine)))
      .filter((k) => !/\bChangeling\b/.test(k.oracleText ?? ''))
      .filter((k) => {
        const untertypen = (vorne(k.typeLine).split('—')[1] ?? '').trim().split(/\s+/);
        return !untertypen.some((t) => KAHEERA_TYPEN.includes(t));
      })
      .map((k) => k.name),
  }),
  // Keine Karte hat dasselbe Manasymbol mehrfach in ihren Kosten.
  'jegantha, the wellspring': (karten) => ({
    karten: karten.filter((k) => doppeltesSymbol(k.manaCost)).map((k) => k.name),
  }),
  // Jede Nichtlandkarte hat Manawert 3 oder mehr.
  'keruga, the macrosage': (karten) => ({
    karten: nichtLaender(karten)
      .filter((k) => (k.cmc ?? 0) < 3)
      .map((k) => k.name),
  }),
  // Jede Nichtlandkarte hat einen geraden Manawert.
  'gyruda, doom of depths': (karten) => ({
    karten: nichtLaender(karten)
      .filter((k) => Math.round(k.cmc ?? 0) % 2 !== 0)
      .map((k) => k.name),
  }),
  // Jede Nichtlandkarte hat einen ungeraden Manawert.
  'obosh, the preypiercer': (karten) => ({
    karten: nichtLaender(karten)
      .filter((k) => Math.round(k.cmc ?? 0) % 2 !== 1)
      .map((k) => k.name),
  }),
  // Alle Nichtlandkarten teilen sich einen Kartentyp. Verstoß sind die Karten ohne den
  // häufigsten Typ - das ist die kleinste Zahl Karten, die man tauschen müsste.
  'umori, the collector': (karten) => {
    const nl = nichtLaender(karten);
    const typenVon = (k: CompanionKarte): string[] =>
      KARTENTYPEN.filter((t) => new RegExp(`\\b${t}\\b`).test(vorne(k.typeLine)));
    const zaehler = new Map<string, number>();
    for (const k of nl) for (const t of typenVon(k)) zaehler.set(t, (zaehler.get(t) ?? 0) + 1);
    const besterTyp = [...zaehler].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!besterTyp) return { karten: [] };
    return { karten: nl.filter((k) => !typenVon(k).includes(besterTyp)).map((k) => k.name) };
  },
  // Jede Nichtlandkarte hat einen anderen Namen.
  'lutri, the spellchaser': (karten) => {
    const mengen = new Map<string, number>();
    for (const k of nichtLaender(karten)) {
      const key = vorne(k.name).toLowerCase();
      mengen.set(key, (mengen.get(key) ?? 0) + k.quantity);
    }
    return {
      karten: nichtLaender(karten)
        .filter((k) => (mengen.get(vorne(k.name).toLowerCase()) ?? 0) > 1)
        .map((k) => k.name),
    };
  },
  // Das Startdeck hat mindestens 20 Karten mehr als das Minimum des Formats.
  'yorion, sky nomad': (karten, format) => {
    const regel = regelFuer(format);
    if (!regel) return { karten: [] };
    const soll = regel.min + 20;
    const ist = karten.reduce((sum, k) => sum + k.quantity, 0);
    return ist >= soll ? { karten: [] } : { karten: [], mindestKarten: soll };
  },
  // Jede bleibende Karte hat eine aktivierte Fähigkeit.
  'zirda, the dawnwaker': (karten) => ({
    karten: karten
      // Ohne bekannten Regeltext (Kartendaten noch nicht geladen) kein Urteil.
      .filter(
        (k) => istPermanent(k) && k.oracleText != null && !hatAktivierteFaehigkeit(k.oracleText),
      )
      .map((k) => k.name),
  }),
};

/**
 * Prüft die Companion-Bedingung gegen das Startdeck (Hauptdeck samt Commander, ohne Companion,
 * Maybeboard und Marken). null = Companion unbekannt oder Bedingung erfüllt.
 */
export function companionVerstoss(
  companion: string,
  startdeck: CompanionKarte[],
  format: string | null,
): CompanionVerstoss | null {
  const regel = COMPANION_REGELN[vorne(companion).toLowerCase()];
  if (!regel) return null;
  const v = regel(startdeck, format);
  const karten = [...new Set(v.karten)].sort((a, b) => a.localeCompare(b));
  if (karten.length === 0 && v.mindestKarten === undefined) return null;
  return { ...v, karten };
}
