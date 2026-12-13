import { fetchMatches, fetchPlayers, fetchRoasts, type MatchCelebration, type Roast } from './api'
import { computeLeaderboard, MIN_GAMES_FOR_RANKING } from '../hooks/useStats'
import type { LeaderboardEntry, Match, User } from '../types'

export interface Fact {
  /** Shown before the text and kept out of right-to-left reordering */
  who?: string
  text: string
  roast?: boolean
}

const ROAST_CHANCE = 0.45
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

/** Lines that scroll through the celebration: points, places, streaks, rivalry, sometimes a burn */
export async function buildFacts(c: MatchCelebration): Promise<Fact[]> {
  if (!baseline) primeFacts()
  const [base, roasts] = await Promise.all([baseline!, loadRoasts().catch(() => [] as Roast[])])
  primeFacts()

  // Rebuild "just before" and "just after" this game from whichever state the snapshot caught
  const saved = { ...(c.match as unknown as Match), createdAt: new Date(c.match.createdAt as string) }
  const included = base.matches.some(m => m.id === c.matchId)
  const others = base.matches.filter(m => m.id !== c.matchId)
  const shift = (sign: 1 | -1) => (p: User) =>
    p.id === c.winnerId ? { ...p, eloRating: p.eloRating + sign * c.winnerDelta }
    : p.id === c.loserId ? { ...p, eloRating: p.eloRating + sign * c.loserDelta }
    : p
  const playersBefore = included ? base.players.map(shift(-1)) : base.players
  const playersAfter = included ? base.players : base.players.map(shift(1))
  const matches = [saved, ...others].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())

  const season = c.seasonNumber
  const before = computeLeaderboard(playersBefore, others, false, season)
  const after = computeLeaderboard(playersAfter, matches, false, season)
  const seasonMatches = matches.filter(m => (m.seasonNumber ?? 1) === season)

  const W = c.winnerName
  const L = c.loserName
  const lost = Math.abs(c.loserDelta)
  // Each candidate carries an interest score; only the top few make it into the popup
  const scored: { score: number; fact: Fact }[] = []
  const add = (score: number, fact: Fact) => scored.push({ score, fact })

  add(30 + c.winnerDelta, { who: W, text: `got +${c.winnerDelta} points!` })
  add(20 + lost, { who: L, text: `lost ${lost} point${lost === 1 ? '' : 's'}` })

  const wNow = rankOf(after, c.winnerId)
  const wWas = rankOf(before, c.winnerId)
  const lNow = rankOf(after, c.loserId)
  const lWas = rankOf(before, c.loserId)
  const ranked = (e?: LeaderboardEntry) => !!e && e.rank > 0

  if (wNow?.rank === 1 && wWas?.rank !== 1) add(100, { who: W, text: 'takes the top spot 👑' })
  else if (ranked(wNow) && ranked(wWas) && wNow!.rank < wWas!.rank) {
    const jump = wWas!.rank - wNow!.rank
    add(88 + jump * 2, { who: W, text: `climbs ${jump > 1 ? `${jump} places ` : ''}to #${wNow!.rank} ⬆️` })
  } else if (ranked(wNow) && !ranked(wWas)) add(85, { who: W, text: `enters the table at #${wNow!.rank} 🎟️` })

  if (ranked(lNow) && ranked(lWas) && lNow!.rank > lWas!.rank) {
    add(lWas!.rank === 1 ? 95 : 72, { who: L, text: lWas!.rank === 1 ? 'loses the top spot 😱' : `drops to #${lNow!.rank} ⬇️` })
  }

  if (ranked(wNow) && wNow!.rank > 1) {
    const above = after.find(e => e.rank === wNow!.rank - 1)
    const gap = above ? above.user.eloRating - c.winnerElo : null
    if (above && gap !== null && gap <= GAP_SHOWN) {
      add(gap <= 10 ? 82 : 55, gap === 0
        ? { who: W, text: `is level on points with ${above.user.displayName} (#${above.rank})` }
        : { who: W, text: `is ${gap} point${gap === 1 ? '' : 's'} away from #${above.rank} (${above.user.displayName})` })
    }
  }
  if (ranked(lNow)) {
    const below = after.find(e => e.rank === lNow!.rank + 1)
    const lead = below ? lNow!.user.eloRating - below.user.eloRating : null
    if (below && lead !== null && lead <= 10) {
      add(62, { who: L, text: `is only ${lead} point${lead === 1 ? '' : 's'} ahead of ${below.user.displayName} now` })
    }
  }

  if (c.upset && c.ratingGap >= 30) add(66 + Math.min(20, c.ratingGap / 10), { who: W, text: `beat someone ${c.ratingGap} points higher 😮` })

  if (wNow?.isProvisional) {
    const left = MIN_GAMES_FOR_RANKING - (wNow.wins + wNow.losses)
    if (left > 0) add(45, { who: W, text: `needs ${left} more game${left === 1 ? '' : 's'} to get a rank` })
  }

  if (c.brokenStreak >= 2) add(70 + c.brokenStreak, { who: L, text: `lost his ${c.brokenStreak}-win streak 💔` })
  if (c.winStreak >= 3) add(58 + Math.min(30, c.winStreak * 2), { who: W, text: `has ${c.winStreak} wins in a row 🔥` })

  const losing = lossesInARow(seasonMatches, c.loserId)
  if (losing >= 3) add(52 + Math.min(20, losing * 2), { who: L, text: `has lost ${losing} in a row 😬` })

  const h2h = seasonMatches.filter(m =>
    (m.winnerId === c.winnerId && m.loserId === c.loserId) || (m.winnerId === c.loserId && m.loserId === c.winnerId))
  if (h2h.length >= 2) {
    const w = h2h.filter(m => m.winnerId === c.winnerId).length
    const l = h2h.length - w
    const lopsided = Math.abs(w - l) >= 5
    add(w === l ? 48 : lopsided ? 50 : 40, w === l
      ? { text: `${W} and ${L} are level ${w}–${l} this season` }
      : w > l
        ? { who: W, text: `leads ${L} ${w}–${l} this season` }
        : { who: L, text: `still leads ${W} ${l}–${w} this season` })
  }

  const seasonWins = seasonMatches.filter(m => m.winnerId === c.winnerId).length
  if (seasonWins === 1) add(70, { who: W, text: 'gets the first win of the season 🎉' })
  else {
    const today = new Date()
    const winsToday = seasonMatches.filter(m => m.winnerId === c.winnerId && sameDay(m.createdAt, today)).length
    if (winsToday >= 3) add(34 + winsToday, { who: W, text: `has ${winsToday} wins today` })
  }

  const facts = scored
    .sort((a, b) => b.score - a.score || Math.random() - 0.5)
    .slice(0, TOP_FACTS)
    .map(s => s.fact)
  if (roasts.length && Math.random() < ROAST_CHANCE) {
    facts.push({ who: L, text: pick(roasts).text, roast: true })
  }
  return facts
}
