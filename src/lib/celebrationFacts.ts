import { fetchMatches, fetchPlayers, fetchRoasts, type MatchCelebration, type Roast } from './api'
import { computeLeaderboard, MIN_GAMES_FOR_RANKING } from '../hooks/useStats'
import type { LeaderboardEntry, Match, User } from '../types'

export interface Fact {
  /** Shown before the text and kept out of right-to-left reordering */
  who?: string
  /** For a burn: who it is said to (`who` is the one saying it) */
  to?: string
  text: string
  roast?: boolean
  roastId?: string
}

const ROAST_TTL_MS = 60_000
const GAP_SHOWN = 40
const TOP_FACTS = 5

let roastCache: { at: number; list: Roast[] } | null = null

export function invalidateRoasts() {
  roastCache = null
}

export async function loadRoasts(): Promise<Roast[]> {
  if (roastCache && Date.now() - roastCache.at < ROAST_TTL_MS) return roastCache.list
  const list = await fetchRoasts()
  roastCache = { at: Date.now(), list }
  return list
}

const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()

function rankOf(board: LeaderboardEntry[], id: string): LeaderboardEntry | undefined {
  return board.find(e => e.user.id === id)
}

function lossesInARow(matches: Match[], id: string): number {
  let n = 0
  for (const m of matches) {
    if (m.winnerId !== id && m.loserId !== id) continue
    if (m.loserId !== id) break
    n++
  }
  return n
}

interface Baseline {
  players: User[]
  matches: Match[]
}

let baseline: Promise<Baseline> | null = null

async function loadBaseline(): Promise<Baseline> {
  const [rawPlayers, rawMatches] = await Promise.all([fetchPlayers(), fetchMatches()])
  return {
    players: rawPlayers.map((p: User & { createdAt: string; lastPlayedAt?: string }) => ({
      ...p,
      createdAt: new Date(p.createdAt),
      lastPlayedAt: p.lastPlayedAt ? new Date(p.lastPlayedAt) : undefined,
    })),
    matches: rawMatches.map((m: Match & { createdAt: string }) => ({ ...m, createdAt: new Date(m.createdAt) })),
  }
}

/**
 * Loads players and matches ahead of time so facts are ready the moment a game is saved;
 * downloading the full history after the save would take most of the animation.
 */
export function primeFacts() {
  const next = loadBaseline()
  baseline ??= next
  next.then(
    () => { baseline = next },
    () => { if (baseline === next) baseline = null },
  )
}

/** The most interesting stats for one or more games saved together (in save order), plus a burn */
export async function buildFacts(games: MatchCelebration[]): Promise<Fact[]> {
  if (!baseline) primeFacts()
  const [base, roasts] = await Promise.all([baseline!, loadRoasts().catch(() => [] as Roast[])])
  primeFacts()

  // Rebuild "just before" and "just after" these games from whichever state the snapshot caught
  const ids = new Set(games.map(g => g.matchId))
  const inSnapshot = new Set(base.matches.filter(m => ids.has(m.id)).map(m => m.id))
  const others = base.matches.filter(m => !ids.has(m.id))
  const total = new Map<string, number>()
  const missing = new Map<string, number>()
  const bump = (map: Map<string, number>, id: string, d: number) => map.set(id, (map.get(id) ?? 0) + d)
  for (const g of games) {
    bump(total, g.winnerId, g.winnerDelta)
    bump(total, g.loserId, g.loserDelta)
    if (!inSnapshot.has(g.matchId)) {
      bump(missing, g.winnerId, g.winnerDelta)
      bump(missing, g.loserId, g.loserDelta)
    }
  }
  const playersAfter = base.players.map(p => (missing.has(p.id) ? { ...p, eloRating: p.eloRating + missing.get(p.id)! } : p))
  const playersBefore = playersAfter.map(p => (total.has(p.id) ? { ...p, eloRating: p.eloRating - total.get(p.id)! } : p))
  const saved = games.map(g => ({ ...(g.match as unknown as Match), createdAt: new Date(g.match.createdAt as string) }))
  const matches = [...saved, ...others].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())

  const season = games[games.length - 1].seasonNumber
  const before = computeLeaderboard(playersBefore, others, false, season)
  const after = computeLeaderboard(playersAfter, matches, false, season)
  const seasonMatches = matches.filter(m => (m.seasonNumber ?? 1) === season)

  const names = new Map<string, string>()
  const lastGame = new Map<string, MatchCelebration>()
  const batchWins = new Map<string, number>()
  const batchLosses = new Map<string, number>()
  for (const g of games) {
    names.set(g.winnerId, g.winnerName)
    names.set(g.loserId, g.loserName)
    lastGame.set(g.winnerId, g)
    lastGame.set(g.loserId, g)
    bump(batchWins, g.winnerId, 1)
    bump(batchLosses, g.loserId, 1)
  }
  const players = [...names.keys()]
  const nameOf = (id: string) => names.get(id)!

  // Each candidate carries an interest score; only the top few make it into the popup
  const scored: { score: number; fact: Fact }[] = []
  const add = (score: number, fact: Fact) => scored.push({ score, fact })
  const ranked = (e?: LeaderboardEntry) => !!e && e.rank > 0

  for (const id of players) {
    const P = nameOf(id)
    const now = rankOf(after, id)
    const was = rankOf(before, id)
    const net = total.get(id) ?? 0
    const wins = batchWins.get(id) ?? 0
    const losses = batchLosses.get(id) ?? 0
    const last = lastGame.get(id)!
    const wonLast = last.winnerId === id

    if (now?.rank === 1 && was?.rank !== 1) add(100, { who: P, text: 'takes the top spot 👑' })
    else if (ranked(now) && ranked(was) && now!.rank < was!.rank) {
      const jump = was!.rank - now!.rank
      add(88 + jump * 2, { who: P, text: `climbs ${jump > 1 ? `${jump} places ` : ''}to #${now!.rank} ⬆️` })
    } else if (ranked(now) && !ranked(was)) add(85, { who: P, text: `enters the table at #${now!.rank} 🎟️` })
    else if (ranked(now) && ranked(was) && now!.rank > was!.rank) {
      add(was!.rank === 1 ? 95 : 72, { who: P, text: was!.rank === 1 ? 'loses the top spot 😱' : `drops to #${now!.rank} ⬇️` })
    }

    if (net > 0 && ranked(now) && now!.rank > 1) {
      const above = after.find(e => e.rank === now!.rank - 1)
      const gap = above ? above.user.eloRating - now!.user.eloRating : null
      if (above && gap !== null && gap <= GAP_SHOWN) {
        add(gap <= 10 ? 82 : 55, gap === 0
          ? { who: P, text: `is level on points with ${above.user.displayName} (#${above.rank})` }
          : { who: P, text: `is ${gap} point${gap === 1 ? '' : 's'} away from #${above.rank} (${above.user.displayName})` })
      }
    }
    if (net < 0 && ranked(now)) {
      const below = after.find(e => e.rank === now!.rank + 1)
      const lead = below ? now!.user.eloRating - below.user.eloRating : null
      if (below && lead !== null && lead <= 10) {
        add(62, { who: P, text: `is only ${lead} point${lead === 1 ? '' : 's'} ahead of ${below.user.displayName} now` })
      }
    }

    if (wins > 0 && now?.isProvisional) {
      const left = MIN_GAMES_FOR_RANKING - (now.wins + now.losses)
      if (left > 0) add(45, { who: P, text: `needs ${left} more game${left === 1 ? '' : 's'} to get a rank` })
    }

    if (wonLast && last.winStreak >= 3) add(58 + Math.min(30, last.winStreak * 2), { who: P, text: `has ${last.winStreak} wins in a row 🔥` })
    if (!wonLast) {
      const losing = lossesInARow(seasonMatches, id)
      if (losing >= 3) add(52 + Math.min(20, losing * 2), { who: P, text: `has lost ${losing} in a row 😬` })
    }

    if (wins + losses >= 2 && losses === 0) add(76, { who: P, text: `won all ${wins} games 🧹` })

    if (wins > 0) {
      const seasonWins = seasonMatches.filter(m => m.winnerId === id).length
      if (seasonWins === wins) add(70, { who: P, text: 'gets the first win of the season 🎉' })
      else {
        const today = new Date()
        const winsToday = seasonMatches.filter(m => m.winnerId === id && sameDay(m.createdAt, today)).length
        if (winsToday >= 3) add(34 + winsToday, { who: P, text: `has ${winsToday} wins today` })
      }
    }
  }

  for (const g of games) {
    if (g.upset && g.ratingGap >= 30) add(66 + Math.min(20, g.ratingGap / 10), { who: g.winnerName, text: `beat someone ${g.ratingGap} points higher 😮` })
    if (g.brokenStreak >= 2) add(70 + g.brokenStreak, { who: g.loserName, text: `lost his ${g.brokenStreak}-win streak 💔` })
  }

  // One rivalry line per pair, told from the side of whoever won their latest game here
  const lastOfPair = new Map<string, MatchCelebration>()
  for (const g of games) lastOfPair.set([g.winnerId, g.loserId].sort().join('|'), g)
  for (const g of lastOfPair.values()) {
    const W = g.winnerName
    const L = g.loserName
    const h2h = seasonMatches.filter(m =>
      (m.winnerId === g.winnerId && m.loserId === g.loserId) || (m.winnerId === g.loserId && m.loserId === g.winnerId))
    if (h2h.length < 2) continue
    const w = h2h.filter(m => m.winnerId === g.winnerId).length
    const l = h2h.length - w
    const lopsided = Math.abs(w - l) >= 5
    add(w === l ? 48 : lopsided ? 50 : 40, w === l
      ? { text: `${W} and ${L} are level ${w}–${l} this season` }
      : w > l
        ? { who: W, text: `leads ${L} ${w}–${l} this season` }
        : { who: L, text: `still leads ${W} ${l}–${w} this season` })
  }

  const facts = scored
    .sort((a, b) => b.score - a.score || Math.random() - 0.5)
    .slice(0, TOP_FACTS)
    .map(s => s.fact)
  // Every celebration ends with a burn that suits whoever says it
  const lastPlayed = games[games.length - 1]
  let winnerSays = Math.random() < 0.5
  const fits = (says: 'winner' | 'loser') => roasts.filter(r => r.speaker === says || r.speaker === 'any' || !r.speaker)
  if (!fits(winnerSays ? 'winner' : 'loser').length) winnerSays = !winnerSays
  const pool = fits(winnerSays ? 'winner' : 'loser')
  if (pool.length) {
    const burn = pick(pool)
    facts.push({
      who: winnerSays ? lastPlayed.winnerName : lastPlayed.loserName,
      to: winnerSays ? lastPlayed.loserName : lastPlayed.winnerName,
      text: burn.text,
      roast: true,
      roastId: burn.id,
    })
  }
  return facts
}
