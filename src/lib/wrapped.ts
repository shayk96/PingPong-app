/**
 * Season Wrapped: the season's story told as stats, for the whole league and for each player.
 * Everything comes from the season's matches, so it works for the running season and past ones.
 */

import type { Roast } from './api'
import { seasonStandings, matchSeason, MIN_SEASON_GAMES } from './seasons'
import { sortByEloWithTiebreak } from './tiebreak'
import type { Match, Season, User } from '../types'

/** Rough length of one game to 11, for the "hours at the table" line */
export const MINUTES_PER_GAME = 10
const DEUCE_FROM = 10
const BAGEL_MAX = 3
const MIN_GAMES_FOR_IMPROVED = 6
const MIN_DEUCES_FOR_CLUTCH = 3

export interface H2H {
  opponentId: string
  wins: number
  losses: number
}

export interface PlayerWrap {
  id: string
  name: string
  games: number
  wins: number
  losses: number
  pointsFor: number
  pointsAgainst: number
  deuceWins: number
  deuceLosses: number
  /** Wins where the opponent scored BAGEL_MAX or less */
  bagels: number
  lucky: number
  longestWinStreak: number
  longestLossStreak: number
  /** ELO won back from the season's lowest point to the end */
  climb: number
  /** Win rate in the first and second half of their season games */
  firstHalf: number
  secondHalf: number
  bestWin: Match | null
  h2h: H2H[]
  /** Final (or current) league rank; null while under MIN_SEASON_GAMES */
  rank: number | null
  elo: number | null
  /** How often a game went the other way than the one before (0–1) */
  swings: number
  archetype: Archetype
}

export interface Archetype {
  emoji: string
  title: string
  line: string
}

export interface LeagueWrap {
  seasonNumber: number
  live: boolean
  matches: Match[]
  totalPoints: number
  activeDays: number
  busiestDay: { date: Date; games: number } | null
  primeHour: number | null
  primeWeekday: number | null
  players: PlayerWrap[]
  grinder: PlayerWrap | null
  improved: PlayerWrap | null
  comeback: PlayerWrap | null
  baker: PlayerWrap | null
  clutch: PlayerWrap | null
  heartbreak: PlayerWrap | null
  luckiest: PlayerWrap | null
  streaker: PlayerWrap | null
  upset: Match | null
  closest: Match | null
  rivalry: { a: string; b: string; aWins: number; bWins: number } | null
  matchOfSeason: { match: Match; score: number } | null
  burn: { roast: Roast; fires: number } | null
  podium: PlayerWrap[]
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
const mode = (xs: number[]) => {
  const count = new Map<number, number>()
  for (const x of xs) count.set(x, (count.get(x) ?? 0) + 1)
  let best: number | null = null
  for (const [x, c] of count) if (best === null || c > count.get(best)!) best = x
  return best
}
const maxBy = <T,>(xs: T[], score: (x: T) => number, min = -Infinity): T | null => {
  let best: T | null = null
  let bestScore = min
  for (const x of xs) {
    const s = score(x)
    if (s > bestScore) {
      best = x
      bestScore = s
    }
  }
  return best
}

export function buildWrapped(
  seasonNumber: number,
  allMatches: Match[],
  players: User[],
  seasons: Season[],
  roasts: Roast[],
): LeagueWrap {
  const matches = allMatches
    .filter(m => matchSeason(m) === seasonNumber)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  const pastSeason = seasons.find(s => s.seasonNumber === seasonNumber && !s.isActive)
  const nameOf = new Map<string, string>(pastSeason?.finalStandings.map(s => [s.playerId, s.displayName]) ?? [])
  for (const p of players) nameOf.set(p.id, p.displayName)

  const ranks = new Map<string, { rank: number | null; elo: number }>()
  if (pastSeason) {
    for (const s of seasonStandings(pastSeason, allMatches)) ranks.set(s.playerId, { rank: s.rank, elo: s.eloRating })
  } else {
    const rows = players.map(p => {
      const games = matches.filter(m => m.winnerId === p.id || m.loserId === p.id)
      return { id: p.id, elo: p.eloRating, wins: games.filter(m => m.winnerId === p.id).length, losses: games.filter(m => m.loserId === p.id).length }
    }).filter(r => r.wins + r.losses > 0)
    const ranked = sortByEloWithTiebreak(rows.filter(r => r.wins + r.losses >= MIN_SEASON_GAMES), r => r, matches)
    ranked.forEach((r, i) => ranks.set(r.id, { rank: i + 1, elo: r.elo }))
    for (const r of rows) if (!ranks.has(r.id)) ranks.set(r.id, { rank: null, elo: r.elo })
  }

  const ids = [...new Set(matches.flatMap(m => [m.playerAId, m.playerBId]))]
  const wraps = ids.map(id => playerWrap(id, nameOf.get(id) ?? '?', matches, ranks.get(id)))
  assignArchetypes(wraps)

  const perDay = new Map<string, { date: Date; games: number }>()
  for (const m of matches) {
    const k = dayKey(m.createdAt)
    const d = perDay.get(k) ?? { date: m.createdAt, games: 0 }
    d.games++
    perDay.set(k, d)
  }

  const pairs = new Map<string, { a: string; b: string; aWins: number; bWins: number }>()
  for (const m of matches) {
    const [a, b] = [m.playerAId, m.playerBId].sort()
    const p = pairs.get(`${a}|${b}`) ?? { a, b, aWins: 0, bWins: 0 }
    if (m.winnerId === a) p.aWins++
    else p.bWins++
    pairs.set(`${a}|${b}`, p)
  }

  const reactionScore = (m: Match) =>
    Object.values(m.reactions ?? {}).reduce((s, n) => s + n, 0) + 2 * (m.comments?.length ?? 0)
  const topMatch = maxBy(matches, reactionScore, 0)

  const topBurn = maxBy(roasts, r => r.fires?.[seasonNumber] ?? 0, 0)
  const established = wraps.filter(w => w.games >= MIN_GAMES_FOR_IMPROVED)

  return {
    seasonNumber,
    live: !pastSeason,
    matches,
    totalPoints: matches.reduce((s, m) => s + m.playerAScore + m.playerBScore, 0),
    activeDays: perDay.size,
    busiestDay: maxBy([...perDay.values()], d => d.games),
    primeHour: mode(matches.map(m => m.createdAt.getHours())),
    primeWeekday: mode(matches.map(m => m.createdAt.getDay())),
    players: wraps,
    grinder: maxBy(wraps, w => w.games),
    improved: maxBy(established, w => w.secondHalf - w.firstHalf, 0),
    comeback: maxBy(wraps, w => w.climb, 0),
    baker: maxBy(wraps, w => w.bagels, 0),
    clutch: maxBy(wraps.filter(w => w.deuceWins + w.deuceLosses >= MIN_DEUCES_FOR_CLUTCH), w => w.deuceWins / (w.deuceWins + w.deuceLosses) + w.deuceWins / 1000, 0),
    heartbreak: maxBy(wraps, w => w.deuceLosses, 0),
    luckiest: maxBy(wraps, w => w.lucky, 0),
    streaker: maxBy(wraps, w => w.longestWinStreak, 1),
    upset: maxBy(matches, m => m.winnerEloDelta, 0),
    closest: maxBy(matches, m => Math.min(m.playerAScore, m.playerBScore) * 100 - Math.abs(m.playerAScore - m.playerBScore), DEUCE_FROM * 100 - 3),
    rivalry: maxBy([...pairs.values()].filter(p => p.aWins + p.bWins >= 2), p => p.aWins + p.bWins),
    matchOfSeason: topMatch ? { match: topMatch, score: reactionScore(topMatch) } : null,
    burn: topBurn ? { roast: topBurn, fires: topBurn.fires![seasonNumber] } : null,
    podium: wraps.filter(w => w.rank !== null && w.rank <= 3).sort((a, b) => a.rank! - b.rank!),
  }
}

function playerWrap(id: string, name: string, matches: Match[], rank?: { rank: number | null; elo: number }): PlayerWrap {
  const games = matches.filter(m => m.playerAId === id || m.playerBId === id)
  const w: Omit<PlayerWrap, 'archetype'> = {
    id, name,
    games: games.length,
    wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0,
    deuceWins: 0, deuceLosses: 0, bagels: 0, lucky: 0,
    longestWinStreak: 0, longestLossStreak: 0, climb: 0,
    firstHalf: 0, secondHalf: 0, bestWin: null, h2h: [],
    rank: rank?.rank ?? null, elo: rank?.elo ?? null,
    swings: 0,
  }
  const h2h = new Map<string, H2H>()
  let elo = 0
  let low = 0
  let streak = 0
  let swings = 0
  let prevWon: boolean | null = null
  games.forEach(m => {
    const isA = m.playerAId === id
    const won = m.winnerId === id
    const mine = isA ? m.playerAScore : m.playerBScore
    const theirs = isA ? m.playerBScore : m.playerAScore
    const opp = isA ? m.playerBId : m.playerAId
    w.pointsFor += mine
    w.pointsAgainst += theirs
    w.lucky += (isA ? m.playerALuckyPoints : m.playerBLuckyPoints) ?? 0
    const deuce = Math.min(mine, theirs) >= DEUCE_FROM
    const rec = h2h.get(opp) ?? { opponentId: opp, wins: 0, losses: 0 }
    if (won) {
      w.wins++
      rec.wins++
      if (deuce) w.deuceWins++
      if (theirs <= BAGEL_MAX) w.bagels++
      if (!w.bestWin || m.winnerEloDelta > w.bestWin.winnerEloDelta) w.bestWin = m
      elo += m.winnerEloDelta
    } else {
      w.losses++
      rec.losses++
      if (deuce) w.deuceLosses++
      elo += m.loserEloDelta
    }
    h2h.set(opp, rec)
    low = Math.min(low, elo)
    streak = prevWon === won ? streak + (won ? 1 : -1) : won ? 1 : -1
    if (prevWon !== null && prevWon !== won) swings++
    prevWon = won
    w.longestWinStreak = Math.max(w.longestWinStreak, streak)
    w.longestLossStreak = Math.max(w.longestLossStreak, -streak)
  })
  w.climb = elo - low
  w.swings = games.length > 1 ? swings / (games.length - 1) : 0
  const half = Math.floor(games.length / 2)
  const rate = (xs: Match[]) => (xs.length ? xs.filter(m => m.winnerId === id).length / xs.length : 0)
  w.firstHalf = rate(games.slice(0, half))
  w.secondHalf = rate(games.slice(half))
  w.h2h = [...h2h.values()]
  return { ...w, archetype: { emoji: '⭐', title: 'Rising Star', line: 'Just getting started — next season is yours.' } }
}

/** Each player gets the personality they stand out most in, compared to the rest of the league */
function assignArchetypes(wraps: PlayerWrap[]) {
  const pool = wraps.filter(w => w.games >= 3)
  if (!pool.length) return
  const per = (n: number, w: PlayerWrap) => n / Math.max(1, w.games)
  const deuces = (w: PlayerWrap) => w.deuceWins + w.deuceLosses
  // metric: higher = more of the trait; null = not enough games to judge
  const traits: { arch: Archetype; metric: (w: PlayerWrap) => number | null }[] = [
    { arch: { emoji: '🥶', title: 'Ice Cold Closer', line: 'Deuce? Please. You live for 10–10.' },
      metric: w => (deuces(w) >= 2 ? w.deuceWins / deuces(w) : null) },
    { arch: { emoji: '🥯', title: 'Bagel Baker', line: 'Fresh bagels served daily. Opponents left hungry.' },
      metric: w => per(w.bagels, w) },
    { arch: { emoji: '🍀', title: 'Lucky Charm', line: 'Net cords, edges, miracles. The table loves you.' },
      metric: w => per(w.lucky, w) },
    { arch: { emoji: '⚙️', title: 'The Grinder', line: 'Always at the table. Your paddle needs a vacation.' },
      metric: w => w.games },
    { arch: { emoji: '🎢', title: 'Rollercoaster', line: 'Win, lose, win, lose. Never boring to watch.' },
      metric: w => w.swings },
    { arch: { emoji: '🧱', title: 'The Wall', line: 'Nothing gets past you. Opponents hit, you return.' },
      metric: w => -per(w.pointsAgainst, w) },
    { arch: { emoji: '🔥', title: 'Heat Check', line: 'Once you start winning, nobody can stop you.' },
      metric: w => w.longestWinStreak / Math.log2(w.games + 1) },
    { arch: { emoji: '📈', title: 'Glow Up', line: 'Started slow, finished strong. Character development.' },
      metric: w => (w.games >= MIN_GAMES_FOR_IMPROVED ? w.secondHalf - w.firstHalf : null) },
    { arch: { emoji: '💔', title: 'Heartbreak Kid', line: 'So close, so often. The deuce gods owe you one.' },
      metric: w => (w.deuceLosses >= 2 ? per(w.deuceLosses, w) : null) },
    { arch: { emoji: '🎯', title: 'Sniper', line: 'Clinical. Efficient. Terrifying win rate.' },
      metric: w => (w.games >= MIN_SEASON_GAMES ? per(w.wins, w) : null) },
  ]
  // How each player ranks in each trait among those it applies to (1 = best in the league)
  const candidates: { w: PlayerWrap; t: number; standing: number }[] = []
  traits.forEach((trait, t) => {
    const scored = pool.flatMap(w => {
      const v = trait.metric(w)
      return v === null ? [] : [{ w, v }]
    })
    for (const { w, v } of scored) {
      const below = scored.filter(x => x.v < v).length
      if (scored.length >= 2) candidates.push({ w, t, standing: below / (scored.length - 1) })
    }
  })
  // Hand out the strongest fits first, a few players per personality so the cast stays varied
  const cap = Math.max(1, Math.ceil(pool.length / traits.length))
  const used = new Map<number, number>()
  const done = new Set<string>()
  for (const c of candidates.sort((a, b) => b.standing - a.standing || b.w.games - a.w.games)) {
    if (c.standing < 0.5 || done.has(c.w.id) || (used.get(c.t) ?? 0) >= cap) continue
    c.w.archetype = traits[c.t].arch
    used.set(c.t, (used.get(c.t) ?? 0) + 1)
    done.add(c.w.id)
  }
  for (const w of pool) {
    if (done.has(w.id)) continue
    w.archetype = w.wins < w.losses
      ? { emoji: '🫡', title: 'The Brave', line: 'Takes on everyone, fears no one. Results pending.' }
      : { emoji: '🧘', title: 'Mr. Consistent', line: 'Steady hands, steady results, zero drama.' }
  }
}

/** Where a value sits among everyone (1 = top), as "top N%" */
export function topPercent(value: number, all: number[]): number {
  const better = all.filter(v => v > value).length
  return Math.max(1, Math.round(((better + 1) / all.length) * 100))
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
