import type { CupResult } from './api'

/** A bracket position: a player id, null for a bye, undefined while still to be decided */
export type CupSlot = string | null | undefined

export interface CupMatchView {
  key: string
  a: CupSlot
  b: CupSlot
  result?: CupResult
  winner: CupSlot
  loser: CupSlot
  /** Both players known and no result yet */
  ready: boolean
  /** One side is a bye — no game is played */
  bye: boolean
}

export interface CupSection {
  /** Places decided by this section, e.g. 1–8 for the main bracket, 5–8 for a placement one */
  lo: number
  hi: number
  rounds: CupMatchView[][]
}

export interface CupBracket {
  sections: CupSection[]
  /** place -> player id (null = nobody, undefined = not decided yet) */
  places: Map<number, CupSlot>
  /** Last round a player reached in the main bracket, for cups without placement games */
  eliminatedIn: Map<string, number>
  finished: boolean
}

/**
 * Order to play the ready games in. The bracket keeps seed 1 in the first slot, so listing games in
 * bracket order would always start with the top seed; this shuffles them per cup, the same on every device.
 */
export function playOrder<T extends { key: string }>(cupId: string, games: T[]): T[] {
  const rank = (key: string) => {
    let h = 2166136261
    for (const ch of `${cupId}:${key}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
    return h >>> 0
  }
  return [...games].sort((x, y) => rank(x.key) - rank(y.key))
}

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/**
 * First-round draw. `seededIds` is in league-table order; the top 4 go into different
 * quarters (1 & 4 in the top half, 2 & 3 in the bottom) so they can't meet before the
 * semi-finals, and take the byes first. Everyone else is placed at random.
 */
export function drawCup(seededIds: string[]): (string | null)[] {
  const n = seededIds.length
  let size = 2
  while (size < n) size *= 2
  const slots: CupSlot[] = Array(size).fill(undefined)
  const seeds = seededIds.slice(0, 4)
  const rest = shuffle(seededIds.slice(4))

  if (size <= 4) {
    // Bracket of 4: the semi-finals are the first round
    const order = size === 2 ? [0, 1] : [0, 3, 2, 1]
    seeds.forEach((id, i) => { slots[order[i]] = id })
    return slots.map(s => s ?? null)
  }

  const q = size / 4
  const seedSlots = [0, 3 * q, 2 * q, q] // seed 1, 2, 3, 4
  seeds.forEach((id, i) => { slots[seedSlots[i]] = id })

  let byes = size - n
  for (const s of seedSlots) {
    if (byes === 0) break
    slots[s + 1] = null
    byes--
  }
  const seedPairs = new Set(seedSlots.map(s => s / 2))
  const otherPairs = shuffle(
    Array.from({ length: size / 2 }, (_, i) => i).filter(i => !seedPairs.has(i))
  )
  for (const pair of otherPairs) {
    if (byes === 0) break
    slots[pair * 2 + (Math.random() < 0.5 ? 0 : 1)] = null
    byes--
  }

  let next = 0
  for (let i = 0; i < size; i++) {
    if (slots[i] === undefined) slots[i] = rest[next++]
  }
  return slots.map(s => s ?? null)
}

/** Rebuild the whole bracket from the draw and the results recorded so far */
export function buildBracket(
  slots: (string | null)[],
  results: Record<string, CupResult>,
  placementMatches: boolean
): CupBracket {
  const sections: CupSection[] = []
  const places = new Map<number, CupSlot>()
  const eliminatedIn = new Map<string, number>()

  const play = (entrants: CupSlot[], lo: number, section: CupSection, round: number) => {
    if (entrants.length === 1) {
      places.set(lo, entrants[0])
      return
    }
    const hi = lo + entrants.length - 1
    const matches: CupMatchView[] = []
    const winners: CupSlot[] = []
    const losers: CupSlot[] = []
    for (let i = 0; i < entrants.length / 2; i++) {
      const a = entrants[2 * i]
      const b = entrants[2 * i + 1]
      const key = `${lo}-${hi}-${i}`
      let winner: CupSlot
      let loser: CupSlot
      let result: CupResult | undefined
      const bye = a === null || b === null
      if (bye) {
        winner = a === null ? b : a
        loser = null
      } else if (a === undefined || b === undefined) {
        winner = undefined
        loser = undefined
      } else {
        result = results[key]
        winner = result?.winnerId
        loser = result ? (result.winnerId === a ? b : a) : undefined
      }
      if (lo === 1 && !bye) {
        if (a) eliminatedIn.set(a, round)
        if (b) eliminatedIn.set(b, round)
      }
      matches.push({ key, a, b, result, winner, loser, ready: !bye && !!a && !!b && !result, bye })
      winners.push(winner)
      losers.push(loser)
    }
    section.rounds[round] = matches
    play(winners, lo, section, round + 1)

    const loserLo = lo + entrants.length / 2
    if (losers.length === 1) {
      places.set(loserLo, losers[0])
    } else if (placementMatches && losers.some(l => l !== null)) {
      const sub: CupSection = { lo: loserLo, hi, rounds: [] }
      sections.push(sub)
      play(losers, loserLo, sub, 0)
    }
  }

  const main: CupSection = { lo: 1, hi: slots.length, rounds: [] }
  sections.push(main)
  play(slots, 1, main, 0)
  sections.sort((x, y) => x.lo - y.lo)

  const finished = sections.every(s => s.rounds.every(r => r.every(m => m.winner !== undefined)))
  return { sections, places, eliminatedIn, finished }
}

/** Round label for a round whose matches decide places lo..lo+size-1 */
export function roundLabel(section: CupSection, round: number): string {
  const size = (section.hi - section.lo + 1) / 2 ** round
  if (section.lo === 1) {
    if (size === 2) return 'Final'
    if (size === 4) return 'Semi-finals'
    if (size === 8) return 'Quarter-finals'
    return `Round of ${size}`
  }
  if (size === 2) return `${ordinal(section.lo)} place`
  return `Places ${section.lo}–${section.lo + size - 1}`
}

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return n + (s[(v - 20) % 10] || s[v] || s[0])
}

/** A match with at least one real player — fully empty bye pairings are not drawn */
export function isVisible(m: CupMatchView): boolean {
  return m.a !== null || m.b !== null
}
