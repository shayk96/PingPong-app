/**
 * Glicko rating certainty, mirrored from server/index.js (GlickoTracker).
 * From Season 3 points are calculated with it on the server; the app replays the same
 * history to show each player's certainty (RD) as a bell curve.
 */
import type { Match } from '../types'

export const GLICKO_FROM_SEASON = 3
export const RD_NEW = 100
export const RD_MIN = 50
const RD_GROWTH_PER_DAY = 125
const RD_SEASON_BUMP = 60
const START_RATING = 800
const Q = Math.log(10) / 400
const DAY_MS = 24 * 60 * 60 * 1000

interface PlayerCertainty {
  rd: number
  last: number | null
  games: number
  streak: number
  r: number
}

function inflateRd(rd: number, idleDays: number): number {
  return Math.min(RD_NEW, Math.sqrt(rd * rd + RD_GROWTH_PER_DAY * Math.max(0, idleDays)))
}

function glickoUpdate(rating: number, rd: number, oppRating: number, oppRd: number, score: number) {
  const g = 1 / Math.sqrt(1 + (3 * Q * Q * oppRd * oppRd) / (Math.PI * Math.PI))
  const e = 1 / (1 + Math.pow(10, (-g * (rating - oppRating)) / 400))
  const d2 = 1 / (Q * Q * g * g * e * (1 - e))
  const precision = 1 / (rd * rd) + 1 / d2
  return { dr: (Q / precision) * g * (score - e), rd: Math.max(RD_MIN, Math.sqrt(1 / precision)) }
}

export class GlickoTracker {
  players = new Map<string, PlayerCertainty>()

  state(pid: string): PlayerCertainty {
    let s = this.players.get(pid)
    if (!s) {
      s = { rd: RD_NEW, last: null, games: 0, streak: 0, r: START_RATING }
      this.players.set(pid, s)
    }
    return s
  }

  beginSeason() {
    for (const s of this.players.values()) {
      s.rd = Math.min(RD_NEW, Math.sqrt(s.rd * s.rd + RD_SEASON_BUMP * RD_SEASON_BUMP))
      s.r = START_RATING
      s.streak = 0
    }
  }

  rdAt(pid: string, time: number): number {
    const s = this.state(pid)
    return s.last === null ? s.rd : inflateRd(s.rd, (time - s.last) / DAY_MS)
  }

  record(m: Match, seasonNumber: number) {
    const time = new Date(m.createdAt).getTime()
    const w = this.state(m.winnerId)
    const l = this.state(m.loserId)
    const rdW = this.rdAt(m.winnerId, time)
    const rdL = this.rdAt(m.loserId, time)
    const up = glickoUpdate(w.r, rdW, l.r, rdL, 1)
    const down = glickoUpdate(l.r, rdL, w.r, rdW, 0)
    const glicko = seasonNumber >= GLICKO_FROM_SEASON
    w.r += glicko ? m.winnerEloDelta : up.dr
    l.r += glicko ? m.loserEloDelta : down.dr
    w.rd = up.rd
    l.rd = down.rd
    w.last = l.last = time
    w.games++
    l.games++
    w.streak = w.streak > 0 ? w.streak + 1 : 1
    l.streak = l.streak < 0 ? l.streak - 1 : -1
  }
}

/** Replay everything up to `until` (default now) and return the tracker */
export function replayCertainty(matches: Match[], currentSeasonNumber: number, until = Date.now()): GlickoTracker {
  const tracker = new GlickoTracker()
  const sorted = matches
    .filter(m => new Date(m.createdAt).getTime() <= until)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
  const lastSeason = Math.max(currentSeasonNumber, ...sorted.map(m => m.seasonNumber ?? 1))
  for (let n = 1; n <= lastSeason; n++) {
    if (n > 1) tracker.beginSeason()
    for (const m of sorted) if ((m.seasonNumber ?? 1) === n) tracker.record(m, n)
  }
  return tracker
}

/** Standard normal CDF (Abramowitz–Stegun) */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z))
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2)
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return z > 0 ? 1 - p : p
}

/** Chance A's true level is above B's, given both ratings and certainties */
export function chanceStronger(ratingA: number, rdA: number, ratingB: number, rdB: number): number {
  return normalCdf((ratingA - ratingB) / Math.sqrt(rdA * rdA + rdB * rdB))
}
