import { describe, expect, it } from 'vitest';
import { Match } from './models';
import { generateYearQuiz, quizRanking, quizScores, recordedSince, sinceText } from './year-quiz';
import {
  CARD_STEP_MS,
  meetingCounts,
  spreadTables,
  estimateWinner,
  cardFace,
  cardStep,
  cardRounds,
  cardSteps,
  shownCardSteps,
  pickQuizCards,
  podTables,
  quizDeckOwners,
  textWithSymbols,
  generateWhoAmI,
  isBlockEnd,
  orderBlocks,
  pauseRound,
  resumeRound,
  statAwards,
  voteAwards,
  voteWinners,
  whoamiHints,
} from './year-quiz-rounds';

const PEOPLE: [string, string][] = [
  ['Anna', 'Atraxa'],
  ['Ben', 'Edgar'],
  ['Cem', 'Krenko'],
];

/** n Partien ab dem 01.08.2026, Sieger reihum; optional mit Siegzug und Rauswurf. */
function games(n: number, extra: Partial<Match> = {}, eliminate = false): Match[] {
  return Array.from({ length: n }, (_, i) => {
    const winner = i % 5 < 3 ? 'Anna' : PEOPLE[1 + (i % 2)][0];
    const day = new Date(Date.UTC(2026, 7, 1 + i)).toISOString();
    return {
      id: `m${i}`,
      date: day,
      mode: 'Normal',
      format: 'Commander',
      winner,
      countsInGeneralStats: true,
      ...extra,
      players: PEOPLE.map(([name, commander]) => ({
        name,
        commander,
        deckId: `${name}-deck`,
        eliminatedBy: eliminate && name !== winner ? winner : undefined,
      })),
    } as Match;
  });
}

const t = (key: string, vars?: Record<string, unknown>) => key + (vars ? JSON.stringify(vars) : '');

describe('year-quiz-rounds', () => {
  it('deckt mit dem Start einen Kartenteil auf, je Schritt einen mehr, Pausen zählen nicht', () => {
    const s = 1_700_000_000_000;
    let round = { startedAt: s };
    expect(cardStep(null, s, 7)).toBe(0);
    expect(cardStep(round, s + 10, 7)).toBe(1);
    expect(cardStep(round, s + CARD_STEP_MS * 2 + 10, 7)).toBe(3);
    const paused = pauseRound(round, s + CARD_STEP_MS * 2 + 10);
    // Während der Pause bleibt es stehen
    expect(cardStep(paused, s + CARD_STEP_MS * 20, 7)).toBe(3);
    round = resumeRound(paused, s + CARD_STEP_MS * 20);
    expect(cardStep(round, s + CARD_STEP_MS * 21, 7)).toBe(4);
    expect(cardStep(round, s + CARD_STEP_MS * 999, 7)).toBe(7);
  });

  it('zerlegt eine Karte ohne ihren Namen und in fester Reihenfolge', () => {
    const face = cardFace({
      name: 'Thalia, Guardian of Thraben',
      manaCost: '{1}{W}',
      typeLine: 'Legendary Creature — Human Soldier',
      oracleText:
        "First strike (This creature deals combat damage before creatures without first strike.)\nNoncreature spells cost {1} more to cast.\nThalia can't be countered.",
      power: '2',
      toughness: '1',
    });
    expect(face).toEqual({
      manaCost: '{1}{W}',
      types: 'Legendary Creature',
      subtypes: 'Human Soldier',
      power: '2',
      toughness: '1',
      text: ['First strike', 'Noncreature spells cost {1} more to cast.', "~ can't be countered."],
      colors: 'W',
    });
    expect(cardSteps(face).map((x) => x.kind + (x.index ?? ''))).toEqual([
      'types',
      'mana',
      'pt',
      'text0',
      'subtypes',
      'text1',
      'text2',
      'art',
    ]);
    const ring = cardFace({
      name: 'Sol Ring',
      manaCost: '{1}',
      typeLine: 'Artifact',
      oracleText: '{T}: Add {C}{C}.',
    });
    expect(cardSteps(ring).map((x) => x.kind)).toEqual(['types', 'mana', 'text', 'art']);
    expect(ring.colors).toBe('');
    expect(textWithSymbols(ring.text[0])).toEqual([
      { symbol: 'T' },
      { text: ': Add ' },
      { symbol: 'C' },
      { symbol: 'C' },
      { text: '.' },
    ]);
    expect(cardSteps(undefined)).toEqual([{ kind: 'art' }]);
  });

  it('Karten-Rätsel: Stichpunkte vor dem ganzen Text, Teile gibt der Quizmaster frei', () => {
    const [round] = cardRounds([
      {
        name: 'Swords to Plowshares',
        manaCost: '{W}',
        typeLine: 'Instant',
        oracleText: 'Exile target creature. Its controller gains life equal to its power.',
        firstPrintImage: 'https://cards.scryfall.io/normal/front/lea.jpg',
      },
    ]);
    const face = round.secret!.face!;
    expect(face.bullets).toHaveLength(3);
    expect(cardSteps(face).map((x) => x.kind)).toEqual([
      'types',
      'mana',
      'bullet',
      'bullet',
      'bullet',
      'fulltext',
      'art',
    ]);
    expect(round.secret!.image).toContain('lea');
    expect(shownCardSteps({ startedAt: 1, shown: [6, 2] }, 99999, 7)).toEqual([6, 2]);
    // Ältere Quizze: nach Zeit
    expect(shownCardSteps({ startedAt: 1 }, 1, 7)).toEqual([0]);
  });

  it('Karten-Rätsel nimmt Karten aus den Decks mehrerer Spieler, ohne Länder', () => {
    const owners = quizDeckOwners(games(10), 2026, ['Anna', 'Ben']);
    expect([...owners.values()].sort()).toEqual(['Anna', 'Ben']);
    const cards = [
      ...[...owners.keys()].map((deckId) => ({ deckId, card: 'Sol Ring', typeLine: 'Artifact' })),
      ...[...owners.keys()].map((deckId) => ({ deckId, card: 'Command Tower', typeLine: 'Land' })),
      { deckId: [...owners.keys()][0], card: 'Llanowar Elves', typeLine: 'Creature — Elf Druid' },
      { deckId: 'fremd', card: 'Black Lotus', typeLine: 'Artifact' },
    ];
    expect(pickQuizCards(cards, owners, 5).sort()).toEqual(['Llanowar Elves', 'Sol Ring']);
  });

  it('erste Turnierrunde: volle Tische je Pod, Rest gemischt, Quizsieger am Tisch seines Pods', () => {
    const pod1 = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];
    const pod2 = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'];
    for (const seed of [0.1, 0.5, 0.9]) {
      let x = seed;
      const random = () => (x = (x * 9301 + 0.49297) % 1);
      const tables = podTables([pod1, pod2], 4, (p) => p === 'b5', random);
      expect(tables.map((t) => t.length)).toEqual([4, 4, 4]);
      const kinds = tables.map((t) => [...new Set(t.map((p) => p[0]))].sort().join(''));
      expect(kinds.sort()).toEqual(['a', 'ab', 'b']);
      const lead = tables.find((t) => t.includes('b5'))!;
      expect(lead.every((p) => p.startsWith('b'))).toBe(true);
      const mixed = tables.find((t) => new Set(t.map((p) => p[0])).size === 2)!;
      expect(mixed.filter((p) => p.startsWith('a')).length).toBe(2);
    }
    // 7 + 6 = 13 Spieler: 4 + 3 + 3 + 3, alle Tische rein
    const odd = podTables([['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'], pod2], 4);
    expect(odd.map((t) => t.length).sort()).toEqual([3, 3, 3, 4]);
    expect(odd.every((t) => new Set(t.map((p) => p[0])).size === 1)).toBe(true);
  });

  it('ordnet die Blöcke MC, Wer bin ich, Karten-Rätsel und erkennt Blockgrenzen', () => {
    const qs = orderBlocks([{ mode: 'artwork' as const }, {}, { mode: 'whoami' as const }, {}]);
    expect(qs.map((q) => q.mode ?? 'mc')).toEqual(['mc', 'mc', 'whoami', 'artwork']);
    expect([0, 1, 2, 3].map((i) => isBlockEnd(qs, i))).toEqual([false, true, true, true]);
  });

  it('Hinweise nennen die Person nicht, der Commander kommt zuletzt', () => {
    const hints = whoamiHints('Anna', games(20), 2026);
    expect(hints.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(hints)).not.toContain('"Anna"');
    expect(hints.at(-1)).toEqual({ key: 'quiz.hint.topCommander', vars: { commander: 'Atraxa' } });
    const qs = generateWhoAmI(games(20), 2026, ['Anna', 'Ben'], 5, () => 0.4, new Map(), 10);
    expect(qs.every((q) => q.mode === 'whoami' && q.options.length === 0)).toBe(true);
    expect(qs.map((q) => q.secret?.answer).sort()).toEqual(['Anna', 'Ben']);
  });

  it('erfasste Werte erst ab 15 Partien, dann mit "erfasst seit"', () => {
    const few = statAwards(games(14, { winTurn: 7 }, true), 2026, ['Anna', 'Ben', 'Cem'], 1);
    expect(few.map((a) => a.key)).not.toContain('quiz.award.blitz');
    expect(few.map((a) => a.key)).not.toContain('quiz.award.executioner');
    expect(whoamiHints('Anna', games(14, {}, true), 2026).map((h) => h.key)).not.toContain(
      'quiz.hint.kills',
    );

    const many = statAwards(games(15, { winTurn: 7 }, true), 2026, ['Anna', 'Ben', 'Cem'], 1);
    const exec = many.find((a) => a.key === 'quiz.award.executioner');
    expect(exec?.winner).toBe('Anna');
    expect(exec?.vars?.['since']).toBe('2026-08');
    expect(sinceText(exec?.vars, t)).toContain('quiz.month.8');
    expect(recordedSince(games(3), () => true)).toBe('2026-08');
  });

  it('kein Statistik-Award bei Gleichstand', () => {
    // Alle haben gleich viele Partien und je ein Deck
    const awards = statAwards(games(5), 2026, ['Anna', 'Ben', 'Cem'], 1);
    expect(awards.map((a) => a.key)).not.toContain('quiz.award.marathon');
    expect(awards.map((a) => a.key)).not.toContain('quiz.award.deckCollector');
  });

  it('MC-Fragen mit Siegart nur ab 15 erfassten Partien', () => {
    const sel = ['Anna', 'Ben', 'Cem'];
    const kinds = (n: number) =>
      generateYearQuiz(games(n, { winCondition: 'combat' }), 2026, sel, 60, () => 0.3, 1).map(
        (q) => q.kind,
      );
    expect(kinds(14).some((k) => k.toLowerCase().includes('condition'))).toBe(false);
  });

  it('Abstimmung: Kategorien und Sieger', () => {
    expect(voteAwards(['salty'], [' Bester Spruch ', ''])).toEqual([
      { type: 'vote', key: 'quiz.award.vote.salty' },
      { type: 'vote', text: 'Bester Spruch' },
    ]);
    expect(voteWinners([])).toEqual([]);
    expect(
      voteWinners([
        { choice: 'A', votes: 2 },
        { choice: 'B', votes: 2 },
        { choice: 'C', votes: 1 },
      ]).sort(),
    ).toEqual(['A', 'B']);
  });

  it('Buzzer-Punkte zählen nur bei richtigem Urteil', () => {
    const scores = quizScores(
      ['Anna', 'Ben'],
      [],
      [],
      [
        { participant: 'Anna', verdict: true, points: 3 },
        { participant: 'Ben', verdict: false, points: null },
      ],
      [{ mode: 'whoami' }],
    );
    expect(scores.get('Anna')).toBe(3);
    expect(scores.get('Ben')).toBe(0);
  });
});

describe('Schätzfrage bei Gleichstand', () => {
  const questions = [{}, { mode: 'estimate' as const, players: ['Anna', 'Ben'] }];
  const answers = [
    { participant: 'Anna', questionIndex: 1, choice: 300 },
    { participant: 'Ben', questionIndex: 1, choice: 450 },
    { participant: 'Cem', questionIndex: 1, choice: 400 },
  ];

  it('wer am nächsten liegt, gewinnt - nur unter den Zugelassenen', () => {
    expect(estimateWinner(questions, answers, [0, 400])).toBe('Ben');
    expect(estimateWinner(questions, answers, [0, null])).toBeNull();
    expect(estimateWinner(questions, answers, [0, 375])).toBeNull();
  });

  it('der Sieger steht allein auf Platz 1', () => {
    const scores = new Map([
      ['Anna', 5],
      ['Ben', 5],
      ['Cem', 3],
    ]);
    expect(quizRanking(scores).map((r) => r.place)).toEqual([1, 1, 3]);
    const ranking = quizRanking(scores, 'Ben');
    expect(ranking.map((r) => [r.name, r.place])).toEqual([
      ['Ben', 1],
      ['Anna', 2],
      ['Cem', 3],
    ]);
  });
});

describe('Turnier ab Runde 2: möglichst wenig Wiedersehen', () => {
  it('12 Spieler an Vierertischen erreichen die Grenzen', () => {
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const players = Array.from({ length: 12 }, (_, i) => `P${i}`);
    const history: string[][] = [players.slice(0, 4), players.slice(4, 8), players.slice(8)];
    const unmet = () => 66 - meetingCounts(history).size;
    const maxMeet = () => Math.max(...meetingCounts(history).values());
    for (let round = 2; round <= 4; round++) {
      const tables = spreadTables(players, 4, meetingCounts(history), random);
      expect(tables.map((t) => t.length)).toEqual([4, 4, 4]);
      expect(new Set(tables.flat()).size).toBe(12);
      history.push(...tables);
      if (round === 2) expect(unmet()).toBe(33);
      if (round === 3) expect(unmet()).toBe(21);
      if (round === 4) expect(unmet()).toBe(12);
      expect(maxMeet()).toBe(2);
    }
  });
});
