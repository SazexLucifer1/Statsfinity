import { describe, expect, it } from 'vitest';
import { Match, MatchPlayer } from './models';
import { optionText, questionText } from './year-quiz';
import {
  QuizPlanData,
  isManaRock,
  planChoice,
  plannedHints,
  plannedQuestions,
  plannedWhoAmI,
  playerColors,
  topCardsOf,
} from './year-quiz-plan';

function match(
  date: string,
  winner: string,
  players: Partial<MatchPlayer>[],
  extra: Partial<Match> = {},
): Match {
  return {
    id: date + winner,
    date,
    mode: 'Normal',
    format: 'Commander',
    winner,
    countsInGeneralStats: true,
    players: players as MatchPlayer[],
    ...extra,
  } as Match;
}

/** Übersetzer, der nur Schlüssel und Platzhalter zeigt. */
const t = (key: string, vars?: Record<string, string | number>) =>
  vars
    ? `${key}(${Object.entries(vars)
        .map(([k, v]) => `${k}=${v}`)
        .join(',')})`
    : key;

const commanderColors = new Map([
  ['Atraxa', 'WUBG'],
  ['Krenko', 'R'],
  ['Edgar', 'WBR'],
  ['Thrasios', 'UG'],
  ['Tymna', 'WB'],
  ['Karn', ''],
]);

const data: QuizPlanData = {
  commanderColors,
  deckBrackets: new Map([
    ['d-atraxa', 4],
    ['d-krenko', 2],
    ['d-edgar', 4],
  ]),
  deckCards: new Map([
    ['d-atraxa', ['Atraxa', 'Sol Ring', 'Cultivate', 'Swords to Plowshares']],
    ['d-krenko', ['Krenko', 'Sol Ring', 'Lightning Bolt']],
    ['d-edgar', ['Edgar', 'Swords to Plowshares', 'Sol Ring']],
  ]),
  excludedCards: new Set(['Sol Ring']),
};

const games = [
  match('2026-08-01T20:00:00Z', 'Fabian', [
    { name: 'Fabian', commander: 'Atraxa', deckId: 'd-atraxa', deckName: 'Superfriends' },
    { name: 'Bene', commander: 'Krenko', deckId: 'd-krenko', deckName: 'Goblins' },
    { name: 'Maik', commander: 'Edgar', deckId: 'd-edgar', deckName: 'Vampire' },
  ]),
  match('2026-08-02T20:00:00Z', 'Fabian', [
    { name: 'Fabian', commander: 'Atraxa', deckId: 'd-atraxa', deckName: 'Superfriends' },
    { name: 'Bene', commander: 'Edgar', deckId: 'd-edgar', deckName: 'Vampire' },
  ]),
  match('2026-08-03T20:00:00Z', 'Maik', [
    { name: 'Fabian', commander: 'Krenko', deckId: 'd-krenko', deckName: 'Goblins' },
    { name: 'Maik', commander: 'Thrasios', partnerCommander: 'Tymna' },
    { name: 'Bene', commander: 'Karn', deckId: 'd-karn-precon', deckIsPrecon: true },
  ]),
  // Draft zählt nicht, Cube schon
  match(
    '2026-08-04T20:00:00Z',
    'Bene',
    [
      { name: 'Bene', commander: 'Krenko' },
      { name: 'Maik', commander: 'Krenko' },
    ],
    { mode: 'Draft' },
  ),
  match(
    '2026-08-05T20:00:00Z',
    'Bene',
    [
      { name: 'Bene', commander: 'Atraxa' },
      { name: 'Fabian', commander: 'Krenko' },
    ],
    { mode: 'Cube' },
  ),
  match('2025-06-01T20:00:00Z', 'Bene', [{ name: 'Bene', commander: 'Krenko' }]),
];

describe('year-quiz-plan', () => {
  it('rechnet Farben aus Commander und Partner', () => {
    expect(
      playerColors(
        { name: 'x', commander: 'Thrasios', partnerCommander: 'Tymna' },
        commanderColors,
      ),
    ).toBe('WUBG');
    expect(playerColors({ name: 'x', commander: 'Karn' }, commanderColors)).toBe('');
    expect(playerColors({ name: 'x', commander: 'Unbekannt' }, commanderColors)).toBeNull();
  });

  it('macht aus Gleichstand eine gemeinsame Antwort', () => {
    const q = planChoice(
      { kind: 'x', key: 'k' },
      [
        ['Bene', 3],
        ['Stefan', 3],
        ['Maik', 1],
      ],
      () => 0.3,
    )!;
    const answer = q.options[q.correct];
    expect(optionText(answer, t)).toBe('Bene & Stefan');
    expect(q.options.map((o) => o.label)).toContain('Maik');
    expect(q.options.map((o) => o.label)).not.toContain('Stefan');
  });

  it('fragt bei "am seltensten" nach den Letzten', () => {
    const q = planChoice(
      { kind: 'x', key: 'k' },
      [
        ['B', 5],
        ['G', 2],
        ['U', 0],
      ],
      () => 0.3,
      [],
      undefined,
      true,
    )!;
    expect(q.options[q.correct].label).toBe('U');
  });

  it('übersetzt Gleichstand in Hinweisen einzeln', () => {
    expect(
      questionText({ key: 'h', vars: { colorKeys: 'pip.W|pip.U', comboCombos: 'WU|-' } }, t),
    ).toBe(
      'h(colorKeys=pip.W|pip.U,comboCombos=WU|-,color=pip.W & pip.U,combo=Azorius & deckView.colorless)',
    );
  });

  it('zählt Karten nach Partien, ohne Mana-Artefakte, Gleichstand nach Decks', () => {
    const personal = games.filter((m) => m.mode !== 'Draft');
    // Fabian: Atraxa-Deck 2 Partien, Krenko-Deck 1 Partie
    expect(topCardsOf(personal, 'Fabian', data.deckCards, data.excludedCards)).toEqual([
      'Atraxa',
      'Cultivate',
      'Swords to Plowshares',
    ]);
    // Bene: Krenko 1, Edgar 1 - Swords to Plowshares (1 Deck) gleichauf, alphabetisch
    expect(topCardsOf(personal, 'Bene', data.deckCards, data.excludedCards, 2)).toEqual([
      'Edgar',
      'Krenko',
    ]);
  });

  it('erkennt Mana-Artefakte', () => {
    expect(isManaRock({ typeLine: 'Artifact', producedMana: ['C'] })).toBe(true);
    expect(isManaRock({ typeLine: 'Artifact', producedMana: ['W', 'B'] })).toBe(true);
    expect(isManaRock({ typeLine: 'Artifact — Equipment' })).toBe(false);
    expect(isManaRock({ typeLine: 'Artifact Creature — Golem', producedMana: ['C'] })).toBe(false);
    expect(isManaRock({ typeLine: 'Sorcery' })).toBe(false);
  });

  it('stellt die Fragen in fester Reihenfolge und zählt Cube mit', () => {
    const qs = plannedQuestions(games, 2026, data, () => 0.3);
    const kinds = qs.map((q) => q.kind);
    expect(kinds[0]).toBe('plan.commanderGames');
    expect(kinds.indexOf('plan.deckCount')).toBe(1);
    const first = qs[0];
    // 2026: drei normale + eine Cube-Partie, Draft zählt nicht; 2025: eine
    expect(first.options[first.correct].label).toBe('4');
    expect(first.vars).toMatchObject({ prev: 1, prevYear: 2025 });
    // Decks wie in der Übersicht: 3 eigene Decks + Thrasios ohne Deck + Karn-Precon + Cube
    // (Atraxa, Krenko ohne Deck) - Krenko und Atraxa ohne Deck sind eigene Einträge
    const decks = qs.find((q) => q.kind === 'plan.deckCount')!;
    expect(decks.options[decks.correct].label).toBe('7');
    const bracket = qs.find((q) => q.kind === 'plan.topBracket')!;
    expect(bracket.options[bracket.correct].vars).toEqual({ n: '4' });
    const precons = qs.find((q) => q.kind === 'plan.preconCount')!;
    expect(precons.options[precons.correct].label).toBe('1');
  });

  it('baut die Hinweise in der geplanten Reihenfolge', () => {
    const hints = plannedHints(
      'Bene',
      ['topColor', 'deckCount', 'topCards', 'topCombo', 'nemesis'],
      games,
      2026,
      data,
    );
    expect(hints.map((h) => h.key)).toEqual([
      'quiz.hint.topColor',
      'quiz.hint.deckCount',
      'quiz.hint.plan.topCards',
      'quiz.hint.plan.topCombo',
      'quiz.hint.nemesis',
    ]);
    // Bene verliert zweimal gegen Fabian, einmal gegen Maik
    expect(hints[4].vars?.['name']).toBe('Fabian');
    const victim = plannedHints('Fabian', ['victim'], games, 2026, data);
    expect(victim[0]?.key).toBe('quiz.hint.victim');
    expect(victim[0]?.vars?.['name']).toBeTruthy();
    const precon = plannedHints('Bene', ['preconGames', 'flopColor'], games, 2026, data);
    expect(precon[0].vars).toEqual({ n: 1, total: 4 });
    // Blau und Grün je einmal (nur Atraxa), Weiß, Schwarz und Rot je zweimal
    expect(precon[1].vars?.['colorKeys']).toBe('pip.U|pip.G');
  });

  it('lässt Personen ohne Partien weg', () => {
    const who = plannedWhoAmI(games, 2026, data);
    expect(who.map((q) => q.player)).toEqual(['Fabian', 'Bene', 'Maik']);
    expect(who.every((q) => q.mode === 'whoami' && q.secret?.answer === q.player)).toBe(true);
  });
});
