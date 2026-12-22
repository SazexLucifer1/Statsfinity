/**
 * Suchtext der eigenen Kartensuche (card_search_index, sql/eigene-kartensuche-2026-12-22.sql):
 * klein, ohne Akzente und Satzzeichen. Der Nachtlauf (scripts/sync-scryfall-bulk.js) füllt die
 * Tabelle mit genau dieser Funktion, die App faltet damit die Eingabe - "Konigin", "Dovins Veto"
 * und "Krenko Mob" finden so ihre Karten.
 *
 * Diese Datei darf nichts importieren - der Nachtlauf lädt sie direkt mit Node.
 */
export function foldCardText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae')
    .replace(/['’‘´`,.]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Bits der Farbidentität in card_search_index.color_mask. */
export function colorMask(colors: readonly string[]): number {
  return colors.reduce((mask, c) => mask | (1 << 'WUBRG'.indexOf(c)), 0);
}

/** Bits der Seltenheiten in card_search_index.rarity_mask. Nur hinten anhängen. */
const RARITIES = ['common', 'uncommon', 'rare', 'mythic', 'special', 'bonus'];

export function rarityMask(rarities: Iterable<string>): number {
  let mask = 0;
  for (const r of rarities) if (RARITIES.includes(r)) mask |= 1 << RARITIES.indexOf(r);
  return mask;
}

/**
 * Reihenfolge der Bits in scryfall_prints.legal_mask und card_search_index.legal_mask
 * (Scryfall-Schlüssel). Neue Formate nur hinten anhängen, höchstens 31.
 */
export const LEGALITY_FORMATS = [
  'standard',
  'future',
  'historic',
  'timeless',
  'gladiator',
  'pioneer',
  'explorer',
  'modern',
  'legacy',
  'pauper',
  'vintage',
  'penny',
  'commander',
  'oathbreaker',
  'standardbrawl',
  'brawl',
  'alchemy',
  'paupercommander',
  'duel',
  'oldschool',
  'premodern',
  'predh',
];
