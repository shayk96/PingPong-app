import { useEffect, useState } from 'react'
import { fetchNvda, type StockSeries } from './api'

let pending: Promise<StockSeries> | null = null

/** NVIDIA daily closes, loaded once per page load and only when `enabled` */
export function useNvda(enabled: boolean): { data: StockSeries | null; error: boolean } {
  const [data, setData] = useState<StockSeries | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!enabled || data) return
    pending ??= fetchNvda().catch(err => {
      pending = null
      throw err
    })
    let alive = true
    pending.then(d => alive && setData(d), () => alive && setError(true))
    return () => {
      alive = false
    }
  }, [enabled, data])
  return { data, error }
}

/** Last close at or before `t` (markets are closed on weekends) */
export function closeAt(points: StockSeries['points'], t: number): number | null {
  let lo = 0
  let hi = points.length - 1
  let found: number | null = null
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].t <= t) {
      found = points[mid].c
      lo = mid + 1
    } else hi = mid - 1
  }
  return found
}

/** Pearson correlation, null when there are too few pairs or no variation */
export function correlation(pairs: [number, number][]): number | null {
  if (pairs.length < 3) return null
  const n = pairs.length
  const mx = pairs.reduce((s, p) => s + p[0], 0) / n
  const my = pairs.reduce((s, p) => s + p[1], 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (const [x, y] of pairs) {
    sxy += (x - mx) * (y - my)
    sxx += (x - mx) ** 2
    syy += (y - my) ** 2
  }
  return sxx === 0 || syy === 0 ? null : sxy / Math.sqrt(sxx * syy)
}

export function describeCorrelation(r: number): string {
  const a = Math.abs(r)
  const strength = a >= 0.7 ? 'strongly' : a >= 0.4 ? 'somewhat' : a >= 0.2 ? 'slightly' : null
  if (!strength) return 'no real link'
  return `${strength} ${r > 0 ? 'moves with NVDA' : 'moves against NVDA'}`
}

export const NVDA_COLOR = 'rgb(118, 185, 0)'
