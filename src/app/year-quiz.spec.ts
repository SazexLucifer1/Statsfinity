import { describe, expect, it } from 'vitest';
import { Match } from './models';
import {
  optionText,
  hintExtras,
  draftPods,
  generateYearQuiz,
  isLiveTracked,
  quizRanking,
  quizScores,
  yearStandings,
} from './year-quiz';

function match(date: string, winner: string, players: [string, string][]): Match {
  return {
    id: date + winner,
    date,
    mode: 'Normal',
    format: 'Commander',
    winner,
    countsInGeneralStats: true,
    players: players.map(([name, commander]) => ({ name, commander })),
  } as Match;
}

describe('year-quiz', () => {
  const matches = [
    match('2026-03-01T20:00:00Z', 'Anna', [
      ['Anna', 'Atraxa'],
      ['Ben', 'Edgar'],
      ['Cem', 'Krenko'],
    ]),
    match('2026-03-08T20:00:00Z', 'Anna', [
      ['Anna', 'Atraxa'],
      ['Ben', 'Edgar'],
      ['Cem', 'Krenko'],
    ]),
    match('2026-04-08T20:00:00Z', 'Ben', [
      ['Anna', 'Atraxa'],
      ['Ben', 'Edgar'],
      ['Dora', 'Ur-Dragon'],
    ]),
    match('2025-04-08T20:00:00Z', 'Cem', [
      ['Cem', 'Krenko'],
      ['Ben', 'Edgar'],
    ]),
  ];

  it('erzeugt Fragen mit eindeutiger, enthaltener Lösung', () => {
    const qs = generateYearQuiz(matches, 2026, ['Anna', 'Ben', 'Cem', 'Dora'], 20, () => 0.3, 1);
    const wins = qs.find((q) => q.kind === 'mostWins')!;
    expect(wins.options[wins.correct].label).toBe('Anna');
    expect(new Set(wins.options.map((o) => o.label)).size).toBe(wins.options.length);
    const total = qs.find((q) => q.kind === 'totalGames')!;
    expect(total.options[total.correct].label).toBe('3');
    for (const q of qs) expect(q.correct).toBeGreaterThanOrEqual(0);
  });

  it('lässt Fragen mit Gleichstand an der Spitze weg', () => {
    const qs = generateYearQuiz(matches, 2026, ['Anna', 'Ben', 'Cem', 'Dora'], 20, Math.random, 1);
    // Atraxa, Edgar: je 3 Partien - kein eindeutiger meistgespielter Commander
    expect(qs.some((q) => q.kind === 'topCommander')).toBe(false);
  });

  it('fragt nur unter den ausgewählten Spielern', () => {
    const qs = generateYearQuiz(matches, 2026, ['Ben', 'Cem'], 20, () => 0.3, 1);
    const wins = qs.find((q) => q.kind === 'mostWins')!;
    // Anna hat mehr Siege, spielt aber nicht mit - unter Ben und Cem führt Ben
    expect(wins.options[wins.correct].label).toBe('Ben');
    expect(wins.options.map((o) => o.label)).not.toContain('Anna');
  });

  it('lässt Spieler unter der Mindestzahl, Draft und Winrate-Fragen zu Personen weg', () => {
    const draft = {
      ...match('2026-05-01T20:00:00Z', 'Dora', [
        ['Dora', 'X'],
        ['Anna', 'Y'],
      ]),
      mode: 'Draft',
    } as Match;
    const qs = generateYearQuiz(
      [...matches, draft, draft, draft],
      2026,
      ['Anna', 'Ben', 'Cem', 'Dora'],
      20,
      () => 0.3,
      2,
    );
    // Dora hat nur eine (zählende) Partie und ist kein Thema
    expect(qs.some((q) => q.player === 'Dora')).toBe(false);
    for (const q of qs) expect(q.options.map((o) => o.label)).not.toContain('Dora');
    expect(qs.some((q) => /WinRate/.test(q.kind) && !q.kind.includes('deck'))).toBe(false);
    const total = qs.find((q) => q.kind === 'totalGames')!;
    expect(total.options[total.correct].label).toBe('3');
  });

  it('fragt nach Farbkombinationen, wenn die Deckfarben bekannt sind', () => {
    const withDecks = matches.map((m) => ({
      ...m,
      players: m.players.map((p) => ({ ...p, deckId: `deck-${p.commander}` })),
    }));
    const colors = new Map<string, string[]>([
      ['deck-Atraxa', ['G', 'W', 'U', 'B']],
      ['deck-Edgar', ['R', 'B']],
      ['deck-Krenko', ['R']],
      ['deck-Ur-Dragon', ['W', 'U', 'B', 'R', 'G']],
    ]);
    // genug Partien für die Farbfragen
    const many = [...withDecks, ...withDecks, ...withDecks, ...withDecks];
    const qs = generateYearQuiz(many, 2026, ['Anna', 'Ben', 'Cem'], 30, () => 0.3, 1, colors);
    const color = qs.find((q) => q.kind === 'topColor')!;
    // Schwarz: Atraxa + Edgar (je 3 Partien) + Ur-Dragon (1) - mehr als jede andere Farbe
    expect(color.options[color.correct].colors).toBe('B');
    const combo = qs.find((q) => q.kind === 'topColorCombo');
    expect(combo === undefined || combo.options.every((o) => o.colors !== undefined)).toBe(true);
  });

  it('verteilt ein Viertel bis die Hälfte auf die Runde und den Rest gleichmäßig auf die Spieler', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
    const cmds = [
      'Atraxa',
      'Edgar',
      'Krenko',
      'Ur-Dragon',
      'Muldrotha',
      'Yuriko',
      'Meren',
      'Sythis',
    ];
    const many: Match[] = [];
    for (let i = 0; i < 200; i++) {
      const ps = [...names].sort(() => rnd() - 0.5).slice(0, 4);
      const w = ps[Math.floor(rnd() * 4)];
      const d = new Date(Date.UTC(2026, 7, 1) + Math.floor(rnd() * 90) * 864e5).toISOString();
      many.push(
        match(
          d,
          w,
          ps.map((p) => [p, cmds[(names.indexOf(p) + Math.floor(rnd() * 3)) % cmds.length]]),
        ),
      );
    }
    const qs = generateYearQuiz(many, 2026, names, 20, rnd);
    expect(qs.length).toBe(20);
    const group = qs.filter((q) => !q.player).length;
    expect(group).toBeGreaterThanOrEqual(5);
    expect(group).toBeLessThanOrEqual(10);
    const per = new Map<string, number>();
    for (const q of qs) if (q.player) per.set(q.player, (per.get(q.player) ?? 0) + 1);
    const counts = [...per.values()];
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  });

  it('baut Vergleiche zum Vorjahr ein und nennt keinen Namen zu oft als Lösung', () => {
    let seed = 3;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const names = [
      'Fabian',
      'Bene',
      'Michi',
      'Maik',
      'Theodor',
      'Adrian',
      'Stefan',
      'Markus',
      'Edgard',
      'Jakob',
      'Alex',
      'Patrick',
    ];
    const cmds = [
      'Atraxa',
      'Edgar',
      'Krenko',
      'Ur-Dragon',
      'Muldrotha',
      'Yuriko',
      'Meren',
      'Sythis',
    ];
    const all: Match[] = [];
    const add = (year: number, n: number, dayStart: number) => {
      for (let i = 0; i < n; i++) {
        const ps = [...names].sort(() => rnd() - 0.5).slice(0, 4);
        // Fabian gewinnt fast immer, wenn er dabei ist
        const w = ps.includes('Fabian') && rnd() < 0.8 ? 'Fabian' : ps[Math.floor(rnd() * 4)];
        const d = new Date(
          Date.UTC(year, 0, 1) + (dayStart + Math.floor(rnd() * 120)) * 864e5,
        ).toISOString();
        all.push(
          match(
            d,
            w,
            ps.map((p) => [p, cmds[(names.indexOf(p) + Math.floor(rnd() * 3)) % cmds.length]]),
          ),
        );
      }
    };
    add(2025, 120, 30);
    add(2026, 200, 200);
    const qs = generateYearQuiz(all, 2026, names, 30, rnd);
    expect(qs.length).toBe(30);
    expect(qs.filter((q) => q.kind.startsWith('compare.')).length).toBeGreaterThanOrEqual(1);
    expect(qs.filter((q) => q.kind.startsWith('compare.')).length).toBeLessThanOrEqual(2);
    const asAnswer = qs.filter((q) => q.options[q.correct].label === 'Fabian').length;
    expect(asAnswer).toBeLessThanOrEqual(2);
  });

  it('zählt Excel-Importe nicht als live erfasst', () => {
    expect(isLiveTracked(match('2026-03-01T20:00:00Z', 'Anna', [['Anna', 'X']]))).toBe(false);
    expect(
      isLiveTracked(
        match('2026-12-31T00:00:00Z', 'Anna', [['Anna', 'X']]),
        Date.parse('2026-11-28'),
      ),
    ).toBe(false);
    expect(
      isLiveTracked(
        match('2026-08-01T20:00:00Z', 'Anna', [['Anna', 'X']]),
        Date.parse('2026-11-28'),
      ),
    ).toBe(true);
  });

  it('wertet die Jahresrangliste erst ab genug Partien', () => {
    const list = yearStandings(matches, 2026, 3);
    expect(list[0]).toMatchObject({ name: 'Anna', qualified: true });
    expect(list.find((s) => s.name === 'Dora')!.qualified).toBe(false);
  });

  it('zählt Punkte und vergibt gleiche Plätze bei Gleichstand', () => {
    const scores = quizScores(
      ['A', 'B', 'C'],
      [
        { participant: 'A', questionIndex: 0, choice: 1 },
        { participant: 'B', questionIndex: 0, choice: 1 },
        { participant: 'C', questionIndex: 0, choice: 0 },
        { participant: 'A', questionIndex: 1, choice: 2 },
      ],
      [1, 2],
    );
    expect(quizRanking(scores)).toEqual([
      { name: 'A', points: 2, place: 1 },
      { name: 'B', points: 1, place: 2 },
      { name: 'C', points: 0, place: 3 },
    ]);
  });

  it('teilt 12 Spieler im Schlangenmuster auf 2 Pods zu je 6', () => {
    const names = Array.from({ length: 12 }, (_, i) => `P${i + 1}`);
    const pods = draftPods(names, 2);
    expect(pods.map((p) => p.length)).toEqual([6, 6]);
    expect(pods[0]).toEqual(['P1', 'P4', 'P5', 'P8', 'P9', 'P12']);
    expect(pods[1]).toEqual(['P2', 'P3', 'P6', 'P7', 'P10', 'P11']);
  });

  it('nennt gleichauf liegende Plätze der Zugreihenfolge zusammen', () => {
    const tr = (k: string, v?: Record<string, string | number>) =>
      k === 'quiz.and'
        ? 'und'
        : k === 'quiz.seats'
          ? `Platz ${v?.['list']} in der Zugreihenfolge`
          : k;
    const seat = (n: string) => ({ label: n, key: 'quiz.seat', vars: { n } });
    expect(optionText({ ...seat('1'), tied: [seat('4')] }, tr)).toBe(
      'Platz 1 und 4 in der Zugreihenfolge',
    );
    expect(optionText({ ...seat('1'), tied: [seat('2'), seat('4')] }, tr)).toBe(
      'Platz 1, 2 und 4 in der Zugreihenfolge',
    );
  });

  it('Hinweis-Extras: Farbsymbole und Kartenbilder', () => {
    expect(hintExtras({ key: 'x', vars: { colorKeys: 'pip.R|pip.G' } })).toEqual({
      colors: [['R'], ['G']],
      cards: [],
    });
    expect(hintExtras({ key: 'x', vars: { comboCombos: 'BRG|-' } }).colors).toEqual([
      ['B', 'R', 'G'],
      ['C'],
    ]);
    expect(
      hintExtras({
        key: 'x',
        vars: {
          cards: 'Tayam, Luminous Enigma, Sol Ring',
          cardList: 'Tayam, Luminous Enigma|Sol Ring',
        },
      }).cards,
    ).toEqual(['Tayam, Luminous Enigma', 'Sol Ring']);
    expect(hintExtras({ key: 'x', vars: { commander: 'A & B' } }).cards).toEqual(['A', 'B']);
  });
});
