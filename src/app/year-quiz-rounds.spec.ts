import { describe, expect, it } from 'vitest';
import { Match } from './models';
import { generateYearQuiz, quizScores, recordedSince, sinceText } from './year-quiz';
import {
  artworkPoints,
  artworkStep,
  ARTWORK_CELLS,
  ARTWORK_STEP_MS,
  generateArtworkRounds,
  generateWhoAmI,
  isBlockEnd,
  orderBlocks,
  pauseRound,
  resumeRound,
  statAwards,
  voteAwards,
  voteWinners,
  whoamiHints,
  whoamiPoints,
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
  it('vergibt 3/2/1 Punkte nach Hinweisen bzw. Pixelstufe', () => {
    expect([0, 1, 2, 3, 4, 9].map(whoamiPoints)).toEqual([3, 3, 2, 1, 1, 1]);
    expect([0, 2, 3, 5, 6, 8].map(artworkPoints)).toEqual([3, 3, 2, 2, 1, 1]);
  });

  it('rechnet die Pixelstufe ohne Pausen', () => {
    const s = 1_700_000_000_000;
    let round = { startedAt: s };
    expect(artworkStep(null, s)).toBe(0);
    expect(artworkStep(round, s + ARTWORK_STEP_MS * 2 + 10)).toBe(2);
    const paused = pauseRound(round, s + ARTWORK_STEP_MS * 2 + 10);
    // Während der Pause steht die Stufe
    expect(artworkStep(paused, s + ARTWORK_STEP_MS * 20)).toBe(2);
    round = resumeRound(paused, s + ARTWORK_STEP_MS * 20);
    expect(artworkStep(round, s + ARTWORK_STEP_MS * 21)).toBe(3);
    expect(artworkStep(round, s + ARTWORK_STEP_MS * 999)).toBe(ARTWORK_CELLS.length);
  });

  it('ordnet die Blöcke MC, Wer bin ich, Artwork und erkennt Blockgrenzen', () => {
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

  it('Artwork-Rätsel nimmt jeden Commander höchstens einmal', () => {
    const qs = generateArtworkRounds(games(10), 2026, ['Anna', 'Ben', 'Cem'], 10);
    expect(qs.map((q) => q.secret?.card).sort()).toEqual(['Atraxa', 'Edgar', 'Krenko']);
    expect(qs.find((q) => q.secret?.card === 'Atraxa')?.secret?.deckId).toBe('Anna-deck');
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
