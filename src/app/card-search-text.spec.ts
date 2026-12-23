import { describe, expect, it } from 'vitest';
import { colorMask, foldCardText, rarityMask } from './card-search-text';

describe('foldCardText', () => {
  it('faltet Akzente, Umlaute und Satzzeichen weg', () => {
    expect(foldCardText('König der Löwen')).toBe('konig der lowen');
    expect(foldCardText("Dovin’s Veto")).toBe('dovins veto');
    expect(foldCardText('Lim-Dûl, the Necromancer')).toBe('lim dul the necromancer');
    expect(foldCardText('Fire // Ice')).toBe('fire ice');
  });

  it('lässt keine Platzhalter für LIKE durch', () => {
    expect(foldCardText('100% _')).toBe('100');
  });
});

describe('Bitmasken', () => {
  it('Farben und Seltenheiten', () => {
    expect(colorMask(['W', 'G'])).toBe(17);
    expect(colorMask([])).toBe(0);
    expect(rarityMask(['rare', 'mythic', 'unbekannt'])).toBe(12);
  });
});
