/**
 * Tie rule for anything ranked by ELO. Two players level on ELO are split by their
 * head-to-head wins in the given matches (the season); ties of three or more, or a
 * level head-to-head, go to win rate, then games played.
 * Keep in sync with sortStandings in server/index.js.
 */

import type { Match } from '../types'

export interface RankKey {
  id: string
  elo: number
  wins: number
  losses: number
}

export function sortByEloWithTiebreak<T>(items: T[], key: (item: T) => RankKey, matches: Match[]): T[] {
  const keyed = items.map(item => ({ item, k: key(item) }))
  const games = (k: RankKey) => k.wins + k.losses
  const winRate = (k: RankKey) => (games(k) > 0 ? k.wins / games(k) : 0)

  keyed.sort((a, b) => b.k.elo - a.k.elo)
  const result: T[] = []
  for (let i = 0; i < keyed.length;) {
    let j = i
    while (j < keyed.length && keyed[j].k.elo === keyed[i].k.elo) j++
    const group = keyed.slice(i, j)
    const h2h = new Map<string, number>()
    if (group.length === 2) {
      const [a, b] = [group[0].k.id, group[1].k.id]
      for (const m of matches) {
        if ((m.winnerId === a && m.loserId === b) || (m.winnerId === b && m.loserId === a)) {
          h2h.set(m.winnerId, (h2h.get(m.winnerId) ?? 0) + 1)
        }
      }
    }
    group.sort(
      (x, y) =>
        (h2h.get(y.k.id) ?? 0) - (h2h.get(x.k.id) ?? 0) ||
        winRate(y.k) - winRate(x.k) ||
        games(y.k) - games(x.k)
    )
    result.push(...group.map(g => g.item))
    i = j
  }
  return result
}
