import {
  BracketCard,
  BracketInput,
  analyzeBracket,
  countFlavor,
  presentCombos,
  storedDeckBracket,
  suggestFlavorTag,
} from './bracket';
import type { SpellbookCardFlags, SpellbookTwoCardCombo } from './card-data.service';

/**
 * Die Bracket-Einstufung ist reine Rechnerei über Kartenlisten - ohne Test würde eine verschobene
 * Schwelle erst dann auffallen, wenn ein Deck in der Oberfläche eine Stufe zu hoch oder zu tief
 * steht, und selbst dann kaum. Deshalb hier je Regel des Updates vom 14.12.2026 ein Fall.
 */

const karte = (name: string, extra: Partial<BracketCard> = {}): BracketCard => ({
  name,
  key: name.toLowerCase(),
  quantity: 1,
  cmc: 2,
  gameChanger: false,
  fastMana: false,
  isCommander: false,
  ...extra,
});

const combo = (
  a: string,
  b: string,
  extra: Partial<SpellbookTwoCardCombo> = {},
): SpellbookTwoCardCombo => ({
  id: `${a}-${b}`,
  cardA: a.toLowerCase(),
  cardB: b.toLowerCase(),
  aMustBeCommander: false,
  bMustBeCommander: false,
  manaValueNeeded: 0,
  bracketTag: 'S',
  popularity: 1000,
  ...extra,
});

const flags = (
  eintraege: Record<string, Partial<SpellbookCardFlags>>,
): Map<string, SpellbookCardFlags> =>
  new Map(
    Object.entries(eintraege).map(([name, f]) => [
      name.toLowerCase(),
      { massLandDenial: false, extraTurn: false, tutor: false, ...f },
    ]),
  );

const basis = (extra: Partial<BracketInput> = {}): BracketInput => ({
  cards: [karte('Llanowar Elves'), karte('Forest')],
  flags: new Map(),
  combos: [],
  ...extra,
});

const gc = (n: number, extra: Partial<BracketCard> = {}) =>
  Array.from({ length: n }, (_, i) => karte(`GC${i}`, { gameChanger: true, ...extra }));

describe('bracket - Regeln des Updates vom 14.12.2026', () => {
  it('stuft ein Deck ohne jeden Befund und ohne Flavor-Thema als Bracket 2 ein', () => {
    const a = analyzeBracket(basis());
    expect(a.bracket).toBe(2);
    expect(a.reasons.map((r) => r.key)).toEqual(['nothing']);
  });

  it('Game Changer: 1-3 Bracket 3, 4-6 Bracket 4, ab 7 Bracket 5', () => {
    expect(analyzeBracket(basis({ cards: gc(1) })).bracket).toBe(3);
    expect(analyzeBracket(basis({ cards: gc(3) })).bracket).toBe(3);
    expect(analyzeBracket(basis({ cards: gc(4) })).bracket).toBe(4);
    expect(analyzeBracket(basis({ cards: gc(6) })).bracket).toBe(4);
    expect(analyzeBracket(basis({ cards: gc(7) })).bracket).toBe(5);
  });

  it('zählt Game Changer nach Menge, nicht nach Zeilen', () => {
    const a = analyzeBracket(basis({ cards: [karte('GC', { gameChanger: true, quantity: 4 })] }));
    expect(a.bracket).toBe(4);
    expect(a.reasons[0].count).toBe(4);
  });

  it('Permanent Fast Mana: schon eine Karte ist Bracket 4, ab vier Bracket 5', () => {
    expect(analyzeBracket(basis({ cards: gc(1, { fastMana: true }) })).bracket).toBe(4);
    expect(analyzeBracket(basis({ cards: gc(3, { fastMana: true }) })).bracket).toBe(4);
    expect(analyzeBracket(basis({ cards: gc(4, { fastMana: true }) })).bracket).toBe(5);
  });

  it('nennt Fast Mana als eigenen Befund neben den Game Changern', () => {
    const a = analyzeBracket(
      basis({ cards: [...gc(2), karte('Mox Opal', { gameChanger: true, fastMana: true })] }),
    );
    expect(a.reasons.map((r) => r.key)).toEqual(['gameChangerFew', 'fastManaFew']);
    expect(a.reasons[1].cards).toEqual(['Mox Opal']);
  });

  it('hebt Mass Land Denial auf Bracket 5', () => {
    const a = analyzeBracket(
      basis({
        cards: [karte('Armageddon'), karte('Forest')],
        flags: flags({ Armageddon: { massLandDenial: true } }),
      }),
    );
    expect(a.bracket).toBe(5);
    expect(a.reasons[0]).toEqual({ key: 'massLandDenial', minimum: 5, cards: ['Armageddon'] });
  });

  it('erlaubt eine Extrazug-Karte, ab zwei Bracket 4', () => {
    const f = flags({ 'Time Warp': { extraTurn: true }, Temporal: { extraTurn: true } });
    expect(analyzeBracket(basis({ cards: [karte('Time Warp')], flags: f })).bracket).toBe(2);
    expect(
      analyzeBracket(basis({ cards: [karte('Time Warp'), karte('Temporal')], flags: f })).bracket,
    ).toBe(4);
    expect(
      analyzeBracket(basis({ cards: [karte('Time Warp', { quantity: 2 })], flags: f })).bracket,
    ).toBe(4);
  });

  it('hebt jede Zwei-Karten-Combo auf Bracket 4, egal wie spät sie kommt', () => {
    const a = analyzeBracket(
      basis({
        cards: [karte('A', { cmc: 7 }), karte('B', { cmc: 6 })],
        combos: [combo('A', 'B', { bracketTag: 'E', manaValueNeeded: 5 })],
      }),
    );
    expect(a.bracket).toBe(4);
    expect(a.reasons[0]).toEqual({ key: 'combo', minimum: 4, cards: ['A + B'] });
  });

  it('nimmt den höchsten Befund', () => {
    const a = analyzeBracket(
      basis({
        cards: [...gc(2), karte('A'), karte('B'), karte('Armageddon')],
        combos: [combo('A', 'B')],
        flags: flags({ Armageddon: { massLandDenial: true } }),
      }),
    );
    expect(a.bracket).toBe(5);
    expect(a.reasons.map((r) => r.key)).toEqual(['massLandDenial', 'gameChangerFew', 'combo']);
  });
});

describe('bracket - Bracket 1 über ein Flavor-Thema', () => {
  // 10 Nicht-Länder + 5 Länder; die Länder treffen das Thema nicht und dürfen nicht mitzählen.
  const deck = (treffer: number, extra: BracketCard[] = []) => {
    const cards = [
      ...Array.from({ length: 10 }, (_, i) => karte(`Karte${i}`)),
      ...Array.from({ length: 5 }, (_, i) => karte(`Land${i}`, { isLand: true })),
      ...extra,
    ];
    const keys = new Set(
      cards
        .filter((c) => !c.isLand)
        .slice(0, treffer)
        .map((c) => c.key),
    );
    return { cards, flavor: countFlavor('art:foot', cards, keys) };
  };

  it('zählt Länder weder als Treffer noch in der Summe', () => {
    const cards = [karte('A'), karte('Wald', { isLand: true })];
    const f = countFlavor('art:foot', cards, new Set(['a', 'wald']));
    expect(f).toEqual({ theme: 'art:foot', matched: 1, total: 1 });
  });

  it('ab 80 % der Nicht-Länder Bracket 1, darunter bleibt es bei 2', () => {
    expect(analyzeBracket(basis(deck(8))).bracket).toBe(1);
    expect(analyzeBracket(basis(deck(7))).bracket).toBe(2);
  });

  it('Flavor schlägt alles, die übrigen Befunde bleiben als Warnung stehen', () => {
    const { cards, flavor } = deck(10, gc(1));
    // Der Game Changer trifft das Thema nicht: 10 von 11 = 91 %.
    const a = analyzeBracket(basis({ cards, flavor }));
    expect(a.bracket).toBe(1);
    expect(a.flavorOverride).toBe(true);
    expect(a.reasons.map((r) => r.key)).toEqual(['flavor', 'gameChangerFew']);
  });
});

describe('bracket - vollständige Combos erkennen', () => {
  it('zählt eine Combo nur, wenn beide Karten im Deck liegen', () => {
    expect(presentCombos([karte('A')], [combo('A', 'B')])).toEqual([]);
    expect(presentCombos([karte('A'), karte('B')], [combo('A', 'B')])).toHaveLength(1);
  });

  it('verlangt die Commander-Zone, wenn die Combo sie verlangt', () => {
    const c = combo('A', 'B', { aMustBeCommander: true });
    expect(presentCombos([karte('A'), karte('B')], [c])).toEqual([]);
    expect(presentCombos([karte('A', { isCommander: true }), karte('B')], [c])).toHaveLength(1);
  });
});

describe('bracket - gespeicherte Stufe', () => {
  it('nimmt die selbst gesetzte vor der automatischen, außerhalb von Commander keine', () => {
    expect(storedDeckBracket({ format: 'Commander', bracket: 5, bracketAuto: 3 })).toEqual({
      level: 5,
      source: 'manual',
    });
    expect(storedDeckBracket({ format: 'Commander', bracket: null, bracketAuto: 3 })).toEqual({
      level: 3,
      source: 'auto',
    });
    expect(storedDeckBracket({ format: 'Modern', bracket: 3, bracketAuto: 3 })).toBeNull();
  });
});

describe('bracket - Flavor-Vorschlag aus Artwork-Tags', () => {
  const karten = (n: number, typeLine = 'Creature — Human') =>
    Array.from({ length: n }, (_, i) => karte(`Karte${i}`, { typeLine }));

  it('schlägt den Tag erst ab 80 % der Nicht-Länder vor, Länder zählen nicht', () => {
    const cards = [
      ...karten(10),
      ...Array.from({ length: 5 }, (_, i) => karte(`Land${i}`, { isLand: true })),
    ];
    const tags = (n: number) =>
      new Map(cards.slice(0, n).map((c) => [c.key, ['barefoot']] as [string, string[]]));
    expect(suggestFlavorTag(cards, tags(8))).toEqual({ tag: 'barefoot', matched: 8, total: 10 });
    expect(suggestFlavorTag(cards, tags(7))).toBeNull();
  });

  it('lässt Stammes-Tags aus, die nur den Kreaturentyp wiederholen', () => {
    const cards = karten(10, 'Creature — Elf Druid');
    const tags = new Map(cards.map((c) => [c.key, ['elf']] as [string, string[]]));
    expect(suggestFlavorTag(cards, tags)).toBeNull();
  });
});
