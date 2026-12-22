import { compareBySortMode, sharedPlaces } from './rank-sort';

const entry = (wins: number, games: number) => ({ wins, games, winRate: (wins / games) * 100 });

describe('sharedPlaces', () => {
  it('gibt bei gleicher Winrate dem mit mehr Spielen den besseren Platz', () => {
    const list = [entry(6, 24), entry(9, 36)].sort(compareBySortMode('winRate'));
    expect(list.map((e) => sharedPlaces(list, 'winRate').get(e))).toEqual([1, 2]);
    expect(list[0].games).toBe(36);
  });

  it('teilt den Platz bei Gleichstand und überspringt danach', () => {
    const list = [entry(5, 10), entry(6, 24), entry(6, 24), entry(2, 20)];
    expect(list.map((e) => sharedPlaces(list, 'winRate').get(e))).toEqual([1, 2, 2, 4]);
  });
});
