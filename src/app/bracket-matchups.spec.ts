import {
  bracketDuels,
  bracketMatrix,
  playerBracketTable,
  recordsByOpponentBracket,
} from './bracket-matchups';
import { Match, MatchPlayer } from './models';

let id = 0;
function match(winner: string, players: MatchPlayer[]): Match {
  return {
    id: `m${++id}`,
    date: '2026-08-01T20:00:00Z',
    mode: 'Normal',
    format: 'Commander',
    players,
    winner,
    countsInGeneralStats: true,
  } as Match;
}
const p = (name: string, deckBracket?: number): MatchPlayer => ({ name, deckBracket });

describe('bracket-matchups', () => {
  const matches = [
    // A (B2) gewinnt gegen B2, B3, B4.
    match('A', [p('A', 2), p('B', 2), p('C', 3), p('D', 4)]),
    // C (B3) gewinnt: für A Niederlage gegen B3, neutral gegen B2 und B4.
    match('C', [p('A', 2), p('B', 2), p('C', 3), p('D', 4)]),
    // Gegner ohne Bracket zählt nicht.
    match('A', [p('A', 2), p('E')]),
  ];

  it('zählt je Gegner: Sieg, Niederlage oder neutral', () => {
    const records = recordsByOpponentBracket(bracketDuels(matches, (pl) => pl.name === 'A'));
    expect(records.map((r) => [r.bracket, r.games, r.wins, r.losses])).toEqual([
      [1, 0, 0, 0],
      [2, 2, 1, 0],
      [3, 2, 1, 1],
      [4, 2, 1, 0],
      [5, 0, 0, 0],
    ]);
    expect(records[1].winRate).toBe(50);
    expect(records[0].winRate).toBeNull();
  });

  it('Teamkameraden sind keine Gegner', () => {
    const team = match('Team 1', [
      { name: 'A', team: 'Team 1', deckBracket: 2 },
      { name: 'B', team: 'Team 1', deckBracket: 3 },
      { name: 'C', team: 'Team 2', deckBracket: 4 },
    ]);
    team.mode = 'Two-Headed Giant' as Match['mode'];
    const duels = bracketDuels([team], (pl) => pl.name === 'A');
    expect(duels.map((d) => d.opponent.name)).toEqual(['C']);
  });

  it('Matrix nur mit eigenem Bracket, Spielertabelle nach Duellen sortiert', () => {
    const duels = bracketDuels(matches);
    const matrix = bracketMatrix(duels);
    expect(matrix.map((r) => r.bracket)).toEqual([2, 3, 4]);
    const b2vsb2 = matrix[0].cells[1];
    expect([b2vsb2.games, b2vsb2.wins, b2vsb2.losses]).toEqual([4, 1, 1]);
    expect(playerBracketTable(duels)[0].name).toBe('A');
  });
});
