import { CompanionKarte, companionVerstoss } from './deck-regeln';

function karte(
  name: string,
  typeLine: string,
  cmc: number,
  extra: Partial<CompanionKarte> = {},
): CompanionKarte {
  return { name, quantity: 1, typeLine, cmc, ...extra };
}

const land = karte('Forest', 'Basic Land — Forest', 0, { oracleText: '({T}: Add {G}.)' });

describe('companionVerstoss', () => {
  it('kennt nur echte Companions', () => {
    expect(companionVerstoss('Sol Ring', [karte('X', 'Creature', 9)], 'Commander')).toBeNull();
  });

  it('Lurrus: bleibende Karten mit Manawert über 2 verletzen, Spontanzauber nicht', () => {
    const v = companionVerstoss(
      'Lurrus of the Dream-Den',
      [
        land,
        karte('Sol Ring', 'Artifact', 1),
        karte('Cultivate', 'Sorcery', 3),
        karte("Atraxa, Praetors' Voice", 'Legendary Creature — Phyrexian Angel Horror', 4),
      ],
      'Commander',
    );
    expect(v?.karten).toEqual(["Atraxa, Praetors' Voice"]);
  });

  it('Keruga, Gyruda und Obosh prüfen nur Nichtlandkarten', () => {
    const deck = [land, karte('Sol Ring', 'Artifact', 1), karte('Cultivate', 'Sorcery', 3)];
    expect(companionVerstoss('Keruga, the Macrosage', deck, null)?.karten).toEqual(['Sol Ring']);
    expect(companionVerstoss('Gyruda, Doom of Depths', deck, null)?.karten).toEqual([
      'Cultivate',
      'Sol Ring',
    ]);
    expect(companionVerstoss('Obosh, the Preypiercer', deck, null)).toBeNull();
  });

  it('Jegantha: dasselbe Manasymbol zweimal, auch hybrid', () => {
    const v = companionVerstoss(
      'Jegantha, the Wellspring',
      [
        karte('Lightning Bolt', 'Instant', 1, { manaCost: '{R}' }),
        karte('Fireball', 'Sorcery', 1, { manaCost: '{X}{R}' }),
        karte('Boros Reckoner', 'Creature — Minotaur', 3, { manaCost: '{R/W}{R/W}{R/W}' }),
        karte('Ball Lightning', 'Creature — Elemental', 3, { manaCost: '{R}{R}{R}' }),
      ],
      null,
    );
    expect(v?.karten).toEqual(['Ball Lightning', 'Boros Reckoner']);
  });

  it('Kaheera: Kreaturen nur mit den fünf Typen, Wechselbalg zählt', () => {
    const v = companionVerstoss(
      'Kaheera, the Orphanguard',
      [
        karte('Savannah Lions', 'Creature — Cat', 1),
        karte('Llanowar Elves', 'Creature — Elf Druid', 1),
        karte('Changeling Outcast', 'Creature — Shapeshifter', 1, { oracleText: 'Changeling' }),
      ],
      null,
    );
    expect(v?.karten).toEqual(['Llanowar Elves']);
  });

  it('Umori: Karten ohne den häufigsten Typ', () => {
    const v = companionVerstoss(
      'Umori, the Collector',
      [
        land,
        karte('A', 'Creature — Elf', 1),
        karte('B', 'Artifact Creature — Golem', 2),
        karte('C', 'Instant', 1),
      ],
      null,
    );
    expect(v?.karten).toEqual(['C']);
  });

  it('Yorion: Commander-Deck erreicht die Mindestzahl nie', () => {
    const v = companionVerstoss('Yorion, Sky Nomad', [{ ...land, quantity: 100 }], 'Commander');
    expect(v).toEqual({ karten: [], mindestKarten: 120 });
  });

  it('Zirda: bleibende Karten ohne aktivierte Fähigkeit, unbekannter Text zählt nicht', () => {
    const v = companionVerstoss(
      'Zirda, the Dawnwaker',
      [
        land,
        karte('Grizzly Bears', 'Creature — Bear', 2, { oracleText: '' }),
        karte('Bonesplitter', 'Artifact — Equipment', 1, {
          oracleText: 'Equipped creature gets +2/+0.\nEquip {1}',
        }),
        karte('Unbekannt', 'Creature — Elf', 1),
      ],
      null,
    );
    expect(v?.karten).toEqual(['Grizzly Bears']);
  });
});
