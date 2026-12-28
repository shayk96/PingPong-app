/**
 * API client for communicating with the backend server
 */

import type { MatchComment } from '../types'

// In production, use relative URL (same origin), in development use localhost
const API_URL = import.meta.env.VITE_API_URL || 
  (import.meta.env.PROD ? '/api' : 'http://localhost:3001/api')

// ============ Players ============

export async function fetchPlayers() {
  const res = await fetch(`${API_URL}/players`)
  if (!res.ok) throw new Error('Failed to fetch players')
  return res.json()
}

export async function createPlayer(displayName: string) {
  const res = await fetch(`${API_URL}/players`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName })
  })
  if (!res.ok) {
    const error = await res.json()
    throw new Error(error.error || 'Failed to create player')
  }
  return res.json()
}

export async function renamePlayer(playerId: string, displayName: string) {
  const res = await fetch(`${API_URL}/players/${playerId}/rename`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName })
  })
  if (!res.ok) {
    const error = await res.json()
    throw new Error(error.error || 'Failed to rename player')
  }
  return res.json()
}

export async function setPlayerRetired(playerId: string, retired: boolean) {
  const res = await fetch(`${API_URL}/players/${playerId}/retire`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ retired })
  })
  if (!res.ok) {
    const error = await res.json()
    throw new Error(error.error || 'Failed to update player')
  }
  return res.json()
}

export async function deletePlayer(playerId: string, password: string) {
  const res = await fetch(`${API_URL}/players/${playerId}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password })
  })
  if (!res.ok) {
    const error = await res.json()
    throw new Error(error.error || 'Failed to delete player')
  }
  return res.json()
}

// ============ Matches ============

export async function fetchMatches() {
  const res = await fetch(`${API_URL}/matches`)
  if (!res.ok) throw new Error('Failed to fetch matches')
  return res.json()
}

export async function createMatch(data: {
  playerAId: string
  playerBId: string
  playerAScore: number
  playerBScore: number
  matchType: number
  playerALuckyPoints?: number
  playerBLuckyPoints?: number
}, { celebrate = true }: { celebrate?: boolean } = {}) {
  const res = await fetch(`${API_URL}/matches`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  })
  if (!res.ok) {
    const error = await res.json()
    throw new Error(error.error || 'Failed to create match')
  }
  const match = await res.json()
  if (celebrate) celebrateMatches([match])
  return match
}

export const MATCH_SAVED_EVENT = 'pingpong:match-saved'

/** Shows one celebration covering every match passed in (matches as returned by createMatch) */
export function celebrateMatches(matches: object[]) {
  const games: MatchCelebration[] = (matches as Record<string, any>[])
    .filter(match => match?.celebration)
    .map(match => ({
      ...match.celebration,
      match,
      matchId: match.id,
      seasonNumber: match.seasonNumber,
      winnerId: match.winnerId,
      loserId: match.loserId,
      winnerDelta: match.winnerEloDelta,
      loserDelta: match.loserEloDelta,
    }))
  if (games.length) window.dispatchEvent(new CustomEvent<MatchCelebration[]>(MATCH_SAVED_EVENT, { detail: games }))
}

export interface MatchCelebration {
  /** The saved match as returned by the server (createdAt is an ISO string) */
  match: Record<string, unknown>
  matchId: string
  seasonNumber: number
  winnerId: string
  loserId: string
  winnerName: string
  loserName: string
  winnerScore: number
  loserScore: number
  winnerElo: number
  winnerDelta: number
  loserDelta: number
  upset: boolean
  ratingGap: number
  winStreak: number
  brokenStreak: number
}

export interface StockSeries {
  price: number
  previousClose: number
  updatedAt: number
  points: { t: number; c: number }[]
}

/** Who a burn makes sense coming from after a game */
export type RoastSpeaker = 'winner' | 'loser' | 'any'

export interface Roast {
  id: string
  text: string
  speaker: RoastSpeaker
  /** season number -> 🔥 votes that season */
  fires?: Record<string, number>
  createdAt: string
}

export async function fireRoast(id: string, delta: 1 | -1): Promise<Roast> {
  const res = await fetch(`${API_URL}/roasts/${id}/fire`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ delta }),
  })
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'Failed to vote')
  return res.json()
}

export async function fetchRoasts(): Promise<Roast[]> {
  const res = await fetch(`${API_URL}/roasts`)
  if (!res.ok) throw new Error('Failed to load the Burn Book')
  return res.json()
}

export async function addRoast(text: string, speaker: RoastSpeaker): Promise<Roast> {
  const res = await fetch(`${API_URL}/roasts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, speaker }),
  })
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'Failed to save')
  return res.json()
}

export async function setRoastSpeaker(id: string, speaker: RoastSpeaker): Promise<Roast> {
  const res = await fetch(`${API_URL}/roasts/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ speaker }),
  })
  if (!res.ok) throw new Error('Failed to update')
  return res.json()
}

export async function deleteRoast(id: string): Promise<void> {
  const res = await fetch(`${API_URL}/roasts/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete')
}

export async function reactToMatch(matchId: string, emoji: string, delta: 1 | -1): Promise<Record<string, number>> {
  const res = await fetch(`${API_URL}/matches/${matchId}/reactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ emoji, delta }),
  })
  if (!res.ok) throw new Error('Failed to react')
  return (await res.json()).reactions
}

export async function addMatchComment(matchId: string, text: string, author: string): Promise<MatchComment[]> {
  const res = await fetch(`${API_URL}/matches/${matchId}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, author }),
  })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to add comment')
  return (await res.json()).comments
}

export async function deleteMatchComment(matchId: string, commentId: string): Promise<MatchComment[]> {
  const res = await fetch(`${API_URL}/matches/${matchId}/comments/${commentId}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete comment')
  return (await res.json()).comments
}

export interface WhatIfOutcome {
  loserScore: number
  winnerDelta: number
  loserDelta: number
}

/** Points for every 11-x result between two players, in both directions; nothing is saved */
export async function fetchWhatIf(playerAId: string, playerBId: string): Promise<{ aWins: WhatIfOutcome[]; bWins: WhatIfOutcome[] }> {
  const res = await fetch(`${API_URL}/matches/what-if?a=${encodeURIComponent(playerAId)}&b=${encodeURIComponent(playerBId)}`)
  if (!res.ok) throw new Error('What-if unavailable')
  return res.json()
}

export async function fetchNvda(): Promise<StockSeries> {
  const res = await fetch(`${API_URL}/stock/nvda`)
  if (!res.ok) throw new Error('Stock price unavailable')
  return res.json()
}

export async function updateMatch(matchId: string, data: {
  playerAScore: number
  playerBScore: number
  playerALuckyPoints?: number
  playerBLuckyPoints?: number
}) {
  const res = await fetch(`${API_URL}/matches/${matchId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  })
  if (!res.ok) {
    const error = await res.json()
    throw new Error(error.error || 'Failed to edit match')
  }
  return res.json()
}

export async function undoMatch(matchId: string) {
  const res = await fetch(`${API_URL}/matches/${matchId}/undo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  })
  if (!res.ok) {
    const error = await res.json()
    throw new Error(error.error || 'Failed to undo match')
  }
  return res.json()
}

export async function deleteMatch(matchId: string) {
  const res = await fetch(`${API_URL}/matches/${matchId}`, {
    method: 'DELETE',
  })
  if (!res.ok) {
    const error = await res.json()
    throw new Error(error.error || 'Failed to delete match')
  }
  return res.json()
}

// ============ ELO History ============

export interface EloHistoryEntry {
  playerId: string
  eloRating: number
  matchId: string | null
  timestamp: string
}

export async function fetchEloHistory(playerIds?: string[]): Promise<EloHistoryEntry[]> {
  const url = playerIds && playerIds.length > 0
    ? `${API_URL}/elo-history?playerIds=${playerIds.join(',')}`
    : `${API_URL}/elo-history`
  const res = await fetch(url)
  if (!res.ok) throw new Error('Failed to fetch ELO history')
  return res.json()
}

// ============ Seasons ============

export interface SeasonResponse {
  seasonNumber: number
  startedAt: string
  endsAt: string | null
  endedAt: string | null
  isActive: boolean
  winnerId: string | null
  winnerName: string | null
  finalStandings: {
    playerId: string
    displayName: string
    eloRating: number
    wins: number
    losses: number
  }[]
}

export async function fetchCurrentSeason(): Promise<SeasonResponse> {
  const res = await fetch(`${API_URL}/seasons/current`)
  if (!res.ok) throw new Error('Failed to fetch current season')
  return res.json()
}

export async function fetchAllSeasons(): Promise<SeasonResponse[]> {
  const res = await fetch(`${API_URL}/seasons`)
  if (!res.ok) throw new Error('Failed to fetch seasons')
  return res.json()
}

export async function endSeason(password: string): Promise<{
  success: boolean
  endedSeason: number
  newSeason: number
  winner: { id: string; displayName: string } | null
}> {
  const res = await fetch(`${API_URL}/seasons/end`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password })
  })
  if (!res.ok) {
    const error = await res.json()
    throw new Error(error.error || 'Failed to end season')
  }
  return res.json()
}

// ============ Room Session ============

export async function fetchActiveRoom(): Promise<Record<string, unknown> | null> {
  const res = await fetch(`${API_URL}/room`)
  if (!res.ok) return null
  return res.json()
}

export async function saveRoom(data: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const res = await fetch(`${API_URL}/room`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw new Error('Failed to save room')
  return res.json()
}

export async function endRoom(): Promise<void> {
  await fetch(`${API_URL}/room`, { method: 'DELETE' })
}

// ============ Cups ============

export type CupStatus = 'active' | 'paused' | 'completed' | 'cancelled'

export interface CupResult {
  matchId: string
  winnerId: string
  loserId: string
  winnerScore: number
  loserScore: number
  at: string
}

export interface Cup {
  id: string
  name: string
  status: CupStatus
  seasonNumber: number | null
  seedIds: string[]
  slots: (string | null)[]
  placementMatches: boolean
  results: Record<string, CupResult>
  /** Game keys to play first, in this order; set by hand */
  order?: string[]
  createdAt: string
  updatedAt: string
}

async function cupRequest(path: string, init: RequestInit, fallback: string): Promise<Cup> {
  const res = await fetch(`${API_URL}/cups${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json' },
  })
  if (!res.ok) {
    const error = await res.json().catch(() => ({}))
    throw new Error(error.error || fallback)
  }
  return res.json()
}

export async function fetchCups(): Promise<Cup[]> {
  const res = await fetch(`${API_URL}/cups`)
  if (!res.ok) throw new Error('Failed to fetch cups')
  return res.json()
}

export function createCup(data: {
  name: string
  seedIds: string[]
  slots: (string | null)[]
  placementMatches: boolean
}) {
  return cupRequest('', { method: 'POST', body: JSON.stringify(data) }, 'Failed to create cup')
}

export function setCupStatus(cupId: string, status: CupStatus) {
  return cupRequest(`/${cupId}`, { method: 'PATCH', body: JSON.stringify({ status }) }, 'Failed to update cup')
}

export function saveCupResult(cupId: string, key: string, result: Omit<CupResult, 'at'>) {
  return cupRequest(`/${cupId}/results`, { method: 'POST', body: JSON.stringify({ key, ...result }) }, 'Failed to save cup result')
}

export function enableCupPlacement(cupId: string) {
  return cupRequest(`/${cupId}/placement`, { method: 'PUT', body: JSON.stringify({ placementMatches: true }) }, 'Failed to add placement games')
}

export function setCupOrder(cupId: string, order: string[]) {
  return cupRequest(`/${cupId}/order`, { method: 'PUT', body: JSON.stringify({ order }) }, 'Failed to reorder games')
}

export function removeCupResult(cupId: string, key: string) {
  return cupRequest(`/${cupId}/results/${key}`, { method: 'DELETE' }, 'Failed to undo cup result')
}

// ============ Health Check ============

export async function checkHealth() {
  try {
    const res = await fetch(`${API_URL}/health`)
    return res.ok
  } catch {
    return false
  }
}
