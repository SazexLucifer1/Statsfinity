import { describe, expect, it } from 'vitest';
import { GameMode, Match } from './models';
import { StatYear } from './stat-years';
import {
  GroupAccess,
  OPEN_ACCESS,
  countsForOthers,
  isLockedForMembers,
  isMyMatch,
  showInHistory,
} from './stats-access';

function match(date: string, players: string[], mode: GameMode = 'Normal'): Match {
  return {
    id: date + players.join(),
    date,
    mode,
    format: 'Commander',
    winner: players[0],
    countsInGeneralStats: true,
    players: players.map((name) => ({ name })),
  } as Match;
}

const years = (...list: StatYear[]) => new Map(list.map((y) => [y.year, y]));
// 2025 abgeschlossen und frei, 2026 gesperrt
const statYears = years(
  { year: 2025, released: true, closedAt: '2025-12-20T20:00:00Z' },
  { year: 2026, released: false, closedAt: null },
);

const member: GroupAccess = {
  statYears,
  canSeeLocked: false,
  hiddenModes: new Set(),
  historyOpen: false,
  myName: 'Ben',
};

const open2025 = match('2025-06-01T18:00:00Z', ['Anna', 'Clara']);
const locked2026 = match('2026-06-01T18:00:00Z', ['Anna', 'Clara']);
const mine2026 = match('2026-06-01T18:00:00Z', ['Anna', 'Ben']);

describe('stats-access', () => {
  it('R2/R3: Zahlen über andere nur aus freigegebenen Jahren', () => {
    expect(countsForOthers(open2025, member)).toBe(true);
    expect(countsForOthers(locked2026, member)).toBe(false);
  });

  it('R4: gemeinsame Partien machen keine Winrate des anderen', () => {
    expect(isMyMatch(mine2026, member)).toBe(true);
    expect(countsForOthers(mine2026, member)).toBe(false);
  });

  it('R2 Verlauf: eigene Partien immer, fremde nur freigegeben', () => {
    expect(showInHistory(mine2026, member)).toBe(true);
    expect(showInHistory(locked2026, member)).toBe(false);
    expect(showInHistory(open2025, member)).toBe(true);
  });

  it('Admin-Schalter öffnet den Verlauf, nicht die Zahlen', () => {
    const opened = { ...member, historyOpen: true };
    expect(showInHistory(locked2026, opened)).toBe(true);
    expect(countsForOthers(locked2026, opened)).toBe(false);
  });

  it('Partien nach dem Abschluss gehören ins nächste Jahr', () => {
    const afterClose = match('2025-12-28T18:00:00Z', ['Anna', 'Clara']);
    expect(countsForOthers(afterClose, member)).toBe(false);
    expect(isLockedForMembers(afterClose, member)).toBe(true);
  });

  it('R5: Verwalter sehen gesperrte Jahre, gesperrte Modi aber nicht (Spoiler-Schutz)', () => {
    const admin: GroupAccess = { ...member, canSeeLocked: true, hiddenModes: new Set(['Draft']) };
    expect(countsForOthers(locked2026, admin)).toBe(true);
    expect(isLockedForMembers(locked2026, admin)).toBe(true);
    const draft = match('2025-06-01T18:00:00Z', ['Anna', 'Clara'], 'Draft');
    expect(countsForOthers(draft, admin)).toBe(false);
    expect(showInHistory(draft, admin)).toBe(false);
  });

  it('R1: eigene Partien im gesperrten Modus bleiben im Verlauf', () => {
    const spoiler = { ...member, hiddenModes: new Set<GameMode>(['Normal']) };
    expect(showInHistory(mine2026, spoiler)).toBe(true);
  });

  it('ohne Jahres-Einstellungen ist alles frei', () => {
    const fresh = { ...member, statYears: new Map() };
    expect(countsForOthers(locked2026, fresh)).toBe(true);
    expect(countsForOthers(locked2026, OPEN_ACCESS)).toBe(true);
  });
});
