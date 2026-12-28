/**
 * Custom hook for calculating player statistics
 * All stats are derived from match history - no denormalization
 */

import { useMemo } from 'react'
import type { Match, User, UserStats, OpponentStat, LeaderboardEntry } from '../types'
import { computePlayerStreaks } from '../lib/streaks'
import { isRetiredIn } from '../lib/seasons'
import { sortByEloWithTiebreak } from '../lib/tiebreak'

/**
 * Calculate comprehensive stats for a single player
 */
export function usePlayerStats(
  playerId: string,
  matches: Match[],
  players: User[]
): UserStats {
  return useMemo(() => {
    // Filter matches involving this player
    const playerMatches = matches.filter(
      (m) => m.winnerId === playerId || m.loserId === playerId
    )

    // Count wins and losses
    const wins = playerMatches.filter((m) => m.winnerId === playerId).length
    const losses = playerMatches.filter((m) => m.loserId === playerId).length
    const totalGames = wins + losses
    const winRate = totalGames > 0 ? (wins / totalGames) * 100 : 0

    // Calculate current streak (sorted by date, most recent first)
    const sortedMatches = [...playerMatches].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
    )
    
    let currentStreak = 0
    let streakType: 'win' | 'loss' | 'none' = 'none'
    
    if (sortedMatches.length > 0) {
      const firstResult = sortedMatches[0].winnerId === playerId ? 'win' : 'loss'
      streakType = firstResult
      
      for (const match of sortedMatches) {
        const isWin = match.winnerId === playerId
        if ((isWin && streakType === 'win') || (!isWin && streakType === 'loss')) {
          currentStreak++
        } else {
          break
        }
      }
    }

    // Calculate per-opponent stats
    const opponentMap = new Map<string, { wins: number; losses: number }>()
    
    for (const match of playerMatches) {
      const opponentId = match.winnerId === playerId ? match.loserId : match.winnerId
      const isWin = match.winnerId === playerId
      
      if (!opponentMap.has(opponentId)) {
        opponentMap.set(opponentId, { wins: 0, losses: 0 })
      }
      
      const stats = opponentMap.get(opponentId)!
      if (isWin) {
        stats.wins++
      } else {
        stats.losses++
      }
    }

    const opponentStats: OpponentStat[] = Array.from(opponentMap.entries()).map(
      ([opponentId, stats]) => {
        const opponent = players.find((p) => p.id === opponentId)
        return {
          opponentId,
          opponentName: opponent?.displayName || 'Unknown Player',
          wins: stats.wins,
          losses: stats.losses
        }
      }
    )

    // Sort opponent stats by total games played
    opponentStats.sort((a, b) => (b.wins + b.losses) - (a.wins + a.losses))

    // Longest all-time win/loss streaks (with the dates they occurred)
    const streaks = computePlayerStreaks(playerMatches, playerId)

    return {
      totalGames,
      wins,
      losses,
      winRate,
      currentStreak,
      streakType,
      longestWinStreak: streaks.longestWin,
      longestLossStreak: streaks.longestLoss,
      opponentStats
    }
  }, [playerId, matches, players])
}

// Minimum games required for established ranking
export const MIN_GAMES_FOR_RANKING = 5

// Inactivity settings (must match server)
const INACTIVITY_GRACE_DAYS = 14

/**
 * Check if player is inactive (hasn't played in more than grace period)
 */
export function isPlayerInactive(_lastPlayedAt: Date | undefined, totalGames?: number): boolean {
  return (totalGames ?? 0) < MIN_GAMES_FOR_RANKING
}

export type PlayerActivity = 'active' | 'inactive' | 'absent'

/**
 * Within a season: 'absent' = no games this season (hidden everywhere until they play),
 * 'inactive' = under 5 games this season or on record, 'active' = everyone else.
 * Without a season only the all-time 5-game rule applies.
 */
export function classifyActivity(
  players: User[],
  matches: Match[],
  seasonNumber?: number
): Map<string, PlayerActivity> {
  const seasonGames = new Map<string, number>()
  if (seasonNumber !== undefined) {
    for (const m of matches) {
      if ((m.seasonNumber ?? 1) !== seasonNumber) continue
      seasonGames.set(m.winnerId, (seasonGames.get(m.winnerId) ?? 0) + 1)
      seasonGames.set(m.loserId, (seasonGames.get(m.loserId) ?? 0) + 1)
    }
  }
  const result = new Map<string, PlayerActivity>()
  for (const p of players) {
    const allTime = (p.wins || 0) + (p.losses || 0)
    if (seasonNumber === undefined) {
      result.set(p.id, isPlayerInactive(p.lastPlayedAt, allTime) ? 'inactive' : 'active')
      continue
    }
    const games = seasonGames.get(p.id) ?? 0
    if (games === 0) result.set(p.id, 'absent')
    else if (games < MIN_GAMES_FOR_RANKING || isPlayerInactive(p.lastPlayedAt, allTime)) result.set(p.id, 'inactive')
    else result.set(p.id, 'active')
  }
  return result
}

/** Ids of players who count as active in the season (and haven't retired from it) */
export function activePlayerIds(players: User[], matches: Match[], seasonNumber?: number): Set<string> {
  const activity = classifyActivity(players, matches, seasonNumber)
  return new Set(
    players.filter(p => activity.get(p.id) === 'active' && !isRetiredIn(p, seasonNumber)).map(p => p.id)
  )
}

/**
 * Calculate leaderboard with rankings and rank changes
 * Given a season, W/L and provisional status (< 5 games) are counted within that
 * season — ELO resets each season, so all-time records would not match the rating.
 * Only established players get a numbered rank.
 * Inactive players (< 5 games on record, or < 5 this season) are hidden unless
 * includeInactive is true. Players retired as of the season, or with no games in it,
 * are always left out.
 */
export function useLeaderboard(
  players: User[],
  matches: Match[],
  includeInactive: boolean = false,
  seasonNumber?: number
): LeaderboardEntry[] {
  return useMemo(
    () => computeLeaderboard(players, matches, includeInactive, seasonNumber),
    [players, matches, includeInactive, seasonNumber],
  )
}

export function computeLeaderboard(
  players: User[],
  matches: Match[],
  includeInactive: boolean = false,
  seasonNumber?: number
): LeaderboardEntry[] {
  const seasonRecord = new Map<string, { wins: number; losses: number }>()
  if (seasonNumber !== undefined) {
    for (const m of matches) {
      if ((m.seasonNumber ?? 1) !== seasonNumber) continue
      const w = seasonRecord.get(m.winnerId) ?? { wins: 0, losses: 0 }
      w.wins++
      seasonRecord.set(m.winnerId, w)
      const l = seasonRecord.get(m.loserId) ?? { wins: 0, losses: 0 }
      l.losses++
      seasonRecord.set(m.loserId, l)
    }
  }
  const recordOf = (user: User) =>
    seasonNumber !== undefined
      ? seasonRecord.get(user.id) ?? { wins: 0, losses: 0 }
      : { wins: user.wins || 0, losses: user.losses || 0 }

  const activity = classifyActivity(players, matches, seasonNumber)
  const inactiveIds = new Set(players.filter(p => activity.get(p.id) === 'inactive').map(p => p.id))

  const playersToRank = players.filter(
    p =>
      !isRetiredIn(p, seasonNumber) &&
      activity.get(p.id) !== 'absent' &&
      (includeInactive || !inactiveIds.has(p.id))
  )

  // Tiebreaks are decided among ranked players only, so unranked ones are sorted apart
  // and merged back by ELO (ranked first when level).
  const seasonMatches =
    seasonNumber === undefined ? matches : matches.filter(m => (m.seasonNumber ?? 1) === seasonNumber)
  const isRanked = (p: User) => {
    const r = recordOf(p)
    return r.wins + r.losses >= MIN_GAMES_FOR_RANKING
  }
  const sortGroup = (list: User[]) =>
    sortByEloWithTiebreak(list, p => ({ id: p.id, elo: p.eloRating, ...recordOf(p) }), seasonMatches)
  const ranked = sortGroup(playersToRank.filter(isRanked))
  const unranked = sortGroup(playersToRank.filter(p => !isRanked(p)))
  const h2hWins = (a: User, b: User) => seasonMatches.filter(m => m.winnerId === a.id && m.loserId === b.id).length
  // Level on ELO across the two groups: head-to-head first, the ranked player when that's level too
  const rankedFirst = (r: User, u: User) =>
    r.eloRating !== u.eloRating ? r.eloRating > u.eloRating : h2hWins(r, u) >= h2hWins(u, r)
  const sortedPlayers: User[] = []
  while (ranked.length || unranked.length) {
    if (!unranked.length || (ranked.length && rankedFirst(ranked[0], unranked[0]))) sortedPlayers.push(ranked.shift()!)
    else sortedPlayers.push(unranked.shift()!)
  }

  const recentMatches = [...matches].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
  )
  const lastMatch = recentMatches[0]

  let establishedRank = 0
  const leaderboard: LeaderboardEntry[] = sortedPlayers.map((user) => {
    const record = recordOf(user)
    const isProvisional = record.wins + record.losses < MIN_GAMES_FOR_RANKING
    const inactive = inactiveIds.has(user.id)
    if (!isProvisional) establishedRank++

    let rankChange = 0
    if (lastMatch) {
      if (user.id === lastMatch.winnerId) {
        rankChange = lastMatch.winnerEloDelta > 20 ? 1 : 0
      } else if (user.id === lastMatch.loserId) {
        rankChange = lastMatch.loserEloDelta < -20 ? -1 : 0
      }
    }

    return {
      user,
      rank: isProvisional ? 0 : establishedRank,
      wins: record.wins,
      losses: record.losses,
      rankChange,
      isProvisional,
      isInactive: inactive || undefined
    }
  })

  return leaderboard
}

/**
 * Get recent matches with player details
 */
export function useRecentMatchesWithPlayers(
  matches: Match[],
  players: User[],
  limitCount: number = 10
) {
  return useMemo(() => {
    const playerMap = new Map(players.map((p) => [p.id, p]))
    
    const recentMatches = [...matches]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limitCount)
      .map((match) => ({
        ...match,
        playerA: playerMap.get(match.playerAId),
        playerB: playerMap.get(match.playerBId),
        winner: playerMap.get(match.winnerId),
        loser: playerMap.get(match.loserId)
      }))
      .filter((m) => m.playerA && m.playerB) // Filter out matches with deleted players

    return recentMatches
  }, [matches, players, limitCount])
}

