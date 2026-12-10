import { describe, expect, it } from 'vitest';
import { Match } from './models';
import {
  StatYear,
  championYear,
  countsForYearRanking,
  isYearReleased,
  matchesOfStatYear,
  statYearOf,
  statYearsOf,
  yearChampion,
  yearRecords,
  yearRevealOrder,
  yearSummary,
} from './stat-years';

function match(date: string, winner: string, players: string[]): Match {
  return {
    id: date + winner,
    date,
    mode: 'Normal',
    format: 'Commander',
    winner,
    countsInGeneralStats: true,
    players: players.map((name) => ({ name, commander: `${name}-Cmd` })),
  } as Match;
}

const years = (...list: StatYear[]) => new Map(list.map((y) => [y.year, y]));

describe('stat-years', () => {
  it('ordnet Partien nach dem Jahresabschluss dem nächsten Jahr zu', () => {
    const y = years({ year: 2026, released: true, closedAt: '2026-12-12T22:00:00Z' });
    expect(statYearOf('2026-12-12T20:00:00Z', y)).toBe(2026);
    expect(statYearOf('2026-12-13T18:00:00Z', y)).toBe(2027);
    expect(statYearOf('2027-03-01T18:00:00Z', y)).toBe(2027);
    // ohne Abschluss: Kalenderjahr
    expect(statYearOf('2025-12-31T18:00:00Z', new Map())).toBe(2025);
  });

  it('zählt Partien vor einem Abschluss im Januar zum Vorjahr', () => {
    const y = years({ year: 2026, released: true, closedAt: '2027-01-09T22:00:00Z' });
    expect(statYearOf('2027-01-05T18:00:00Z', y)).toBe(2026);
    expect(statYearOf('2027-01-10T18:00:00Z', y)).toBe(2027);
  });

  it('gibt ohne Einstellung alles frei, sonst nur freigegebene Jahre', () => {
    expect(isYearReleased(2026, new Map())).toBe(true);
    const y = years({ year: 2025, released: true, closedAt: null });
    expect(isYearReleased(2025, y)).toBe(true);
    expect(isYearReleased(2026, y)).toBe(false);
  });

  it('nennt die Jahre mit Partien plus das laufende', () => {
    const list = statYearsOf(
      [match('2025-05-01T18:00:00Z', 'A', ['A'])],
      new Map(),
      new Date('2026-06-01T00:00:00Z'),
    );
    expect(list).toEqual([2026, 2025]);
  });

  const games: Match[] = [];
  // 2025: Anna 10 Partien, 6 Siege; Ben 10 Partien, 4 Siege; Cem 2 Partien, 2 Siege
  for (let i = 0; i < 10; i++) {
    games.push(
      match(`2025-03-${String(i + 1).padStart(2, '0')}T18:00:00Z`, i < 6 ? 'Anna' : 'Ben', [
        'Anna',
        'Ben',
      ]),
    );
  }
  games.push(match('2025-04-01T18:00:00Z', 'Cem', ['Cem']));
  games.push(match('2025-04-02T18:00:00Z', 'Cem', ['Cem']));
  // 2026: Ben gewinnt 10 von 10
  for (let i = 0; i < 10; i++) {
    games.push(
      match(`2026-03-${String(i + 1).padStart(2, '0')}T18:00:00Z`, 'Ben', ['Anna', 'Ben']),
    );
  }

  it('kürt den Meister ab 10 Partien', () => {
    expect(yearChampion(games, 2025, new Map())?.name).toBe('Anna');
    expect(yearChampion(games, 2026, new Map())?.name).toBe('Ben');
  });

  it('zählt für den Meister nur Commander-Partien (alle Modi, Spezialevent ohne Format)', () => {
    const extra: Match[] = [];
    for (let i = 0; i < 12; i++) {
      extra.push({
        ...match(`2026-05-${String(i + 1).padStart(2, '0')}T18:00:00Z`, 'Cem', ['Cem', 'Ben']),
        format: 'Modern',
      });
      extra.push({
        ...match(`2026-06-${String(i + 1).padStart(2, '0')}T18:00:00Z`, 'Cem', ['Cem', 'Ben']),
        mode: 'Draft',
        format: null,
      });
    }
    expect(yearChampion([...games, ...extra], 2026, new Map())?.name).toBe('Ben');
    expect(countsForYearRanking({ mode: 'Spezialevent', format: null })).toBe(true);
    expect(countsForYearRanking({ mode: 'Draft', format: 'Commander' })).toBe(true);
    expect(countsForYearRanking({ mode: 'Draft', format: null })).toBe(false);
  });

  it('nimmt den Meister des zuletzt abgeschlossenen, freigegebenen Jahres', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    // 2026 läuft noch: Meister ist der von 2025
    const open = years(
      { year: 2025, released: true, closedAt: null },
      { year: 2026, released: false, closedAt: null },
    );
    expect(championYear(games, open, now)).toBe(2025);
    // 2026 abgeschlossen, aber noch gesperrt: weiter 2025
    const closedLocked = years(
      { year: 2025, released: true, closedAt: null },
      { year: 2026, released: false, closedAt: '2026-11-30T00:00:00Z' },
    );
    expect(championYear(games, closedLocked, now)).toBe(2025);
    // abgeschlossen und freigegeben: 2026
    const closed = years(
      { year: 2025, released: true, closedAt: null },
      { year: 2026, released: true, closedAt: '2026-11-30T00:00:00Z' },
    );
    expect(championYear(games, closed, now)).toBe(2026);
  });

  it('fasst ein Jahr für den Vergleich zusammen', () => {
    const s = yearSummary(matchesOfStatYear(games, 2025, new Map()));
    expect(s.games).toBe(12);
    expect(s.players).toBe(3);
    expect(s.commanders).toBe(3);
    expect(s.topCommander?.name).toBe('Anna-Cmd');
    expect(s.commanderNames[0]).toBe('Anna-Cmd');
    expect(s.commanderNames).toHaveLength(3);
  });

  it('kennt den meistgespielten Commander je Person', () => {
    const records = yearRecords(matchesOfStatYear(games, 2025, new Map()));
    const anna = records.find((r) => r.name === 'Anna');
    expect(anna?.topCommander?.name).toBe('Anna-Cmd');
  });
});

describe('yearRevealOrder', () => {
  const rec = (name: string, wins: number, games: number) => ({
    name,
    games,
    wins,
    winRate: (wins / games) * 100,
    topCommander: null,
  });
  it('deckt vom letzten Platz zum ersten auf, nur ab 10 Partien', () => {
    const current = [rec('A', 6, 10), rec('B', 4, 12), rec('C', 3, 5), rec('D', 1, 10)];
    const previous = [rec('B', 5, 10), rec('A', 2, 10), rec('D', 1, 4)];
    const order = yearRevealOrder(current, previous);
    expect(order.map((e) => e.name)).toEqual(['D', 'B', 'A']);
    expect(order.map((e) => e.place)).toEqual([3, 2, 1]);
    expect(order[2].previousPlace).toBe(2);
    expect(order[1].previousPlace).toBe(1);
    expect(order[0].previous?.games).toBe(4);
    expect(order[0].previousPlace).toBeNull();
  });
});
