import { useMemo, useState } from 'react'
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
  Legend,
} from 'chart.js'
import { Line } from 'react-chartjs-2'
import { luckyTrackingStart } from '../../lib/hallOfFame'
import { NVDA_COLOR, closeAt, correlation, describeCorrelation, useNvda } from '../../lib/nvda'
import { NvdaToggle } from './NvdaToggle'
import type { Match, Season, User } from '../../types'

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend)

type Granularity = 'day' | 'week' | 'month' | 'season'
type Metric = 'pct' | 'count'
/** What the day/week/month view covers: the page's season, every season, or picked dates */
type Range = 'season' | 'all' | 'custom'

function toInputDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function fromInputDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

interface Tally {
  lucky: number
  against: number
  scored: number
  conceded: number
  games: number
}

const COLORS = ['rgb(250, 204, 21)', 'rgb(59, 130, 246)', 'rgb(168, 85, 247)', 'rgb(34, 197, 94)', 'rgb(236, 72, 153)']
const MAX_COMPARE = COLORS.length - 1

function periodOf(m: Match, gran: Granularity): { key: number; label: string } {
  if (gran === 'season') {
    const n = m.seasonNumber ?? 1
    return { key: n, label: `Season ${n}` }
  }
  const d = new Date(m.createdAt)
  const start =
    gran === 'day' ? new Date(d.getFullYear(), d.getMonth(), d.getDate())
    : gran === 'week' ? new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay())
    : new Date(d.getFullYear(), d.getMonth(), 1)
  const label =
    gran === 'month'
      ? start.toLocaleDateString(undefined, { month: 'short', year: '2-digit' })
      : (gran === 'week' ? 'Wk ' : '') + start.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  return { key: start.getTime(), label }
}

const DAY_MS = 24 * 60 * 60 * 1000
const SEASON_UNIT_DAYS = { day: 1, week: 7, month: 30 } as const

/** Day/week/month number counted from the start of the match's season (months are 30-day blocks) */
function seasonPeriodOf(m: Match, gran: Exclude<Granularity, 'season'>, seasonStart: Date): { key: number; label: string } {
  const start = new Date(seasonStart.getFullYear(), seasonStart.getMonth(), seasonStart.getDate()).getTime()
  const d = new Date(m.createdAt)
  const day = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - start) / DAY_MS)
  const n = Math.floor(Math.max(0, day) / SEASON_UNIT_DAYS[gran]) + 1
  return { key: n, label: `${gran === 'day' ? 'Day' : gran === 'week' ? 'Wk' : 'Month'} ${n}` }
}

/** Point shapes for this season and each season it's compared with */
const SEASON_POINTS = ['circle', 'triangle', 'rect', 'star', 'crossRot'] as const

/** Older seasons fade more, so this season stays the boldest line */
function seasonAlpha(idx: number): number {
  return Math.max(0.22, 0.55 - 0.12 * (idx - 1))
}

function fade(color: string, alpha: number): string {
  return color.replace('rgb', 'rgba').replace(')', `, ${alpha})`)
}

/** Least-squares slope over the period index, ignoring periods without games */
function trend(values: (number | null)[]): { slope: number; line: (number | null)[] } | null {
  const pts = values.flatMap((v, i) => (v === null ? [] : [[i, v] as const]))
  if (pts.length < 2) return null
  const n = pts.length
  const mx = pts.reduce((s, p) => s + p[0], 0) / n
  const my = pts.reduce((s, p) => s + p[1], 0) / n
  let num = 0
  let den = 0
  for (const [x, y] of pts) {
    num += (x - mx) * (y - my)
    den += (x - mx) ** 2
  }
  const slope = den === 0 ? 0 : num / den
  const first = pts[0][0]
  const last = pts[n - 1][0]
  return {
    slope,
    line: values.map((_, i) => (i === first || i === last ? my + slope * (i - mx) : null)),
  }
}

export function LuckyPointsChart({
  player,
  players,
  matches,
  allMatches,
  seasons,
  seasonNumber,
}: {
  player: User
  players: User[]
  /** Matches in the page's season scope, used for day/week/month */
  matches: Match[]
  /** Full history, used for the per-season view */
  allMatches: Match[]
  seasons: Season[]
  /** The season shown on the page (current season when viewing all), compared with the one before it */
  seasonNumber: number | undefined
}) {
  const [gran, setGran] = useState<Granularity>('week')
  const [metric, setMetric] = useState<Metric>('pct')
  const [showUnlucky, setShowUnlucky] = useState(false)
  const [showSlope, setShowSlope] = useState(false)
  const [range, setRange] = useState<Range>('season')
  const [customFrom, setCustomFrom] = useState(() => toInputDate(new Date(Date.now() - 30 * DAY_MS)))
  const [customTo, setCustomTo] = useState(() => toInputDate(new Date()))
  const [vsSeasons, setVsSeasons] = useState<number[]>([])
  const [compareIds, setCompareIds] = useState<string[]>([])
  const [picking, setPicking] = useState(false)
  const [showNvda, setShowNvda] = useState(false)
  const nvda = useNvda(true)

  const seasonStarts = useMemo(
    () => new Map(seasons.map(s => [s.seasonNumber, new Date(s.startedAt)])),
    [seasons],
  )
  const trackingStart = useMemo(() => luckyTrackingStart(allMatches), [allMatches])
  // Earlier seasons that have lucky points recorded, newest first
  const previousSeasons = useMemo(() => {
    if (seasonNumber === undefined || trackingStart === null) return []
    const tracked = new Set(
      allMatches.filter(m => new Date(m.createdAt).getTime() >= trackingStart).map(m => m.seasonNumber ?? 1),
    )
    return [...tracked].filter(n => n < seasonNumber && seasonStarts.has(n)).sort((a, b) => b - a)
  }, [allMatches, trackingStart, seasonNumber, seasonStarts])
  const shownVs = vsSeasons.filter(n => previousSeasons.includes(n)).sort((a, b) => b - a)
  const seasonMode = shownVs.length > 0 && gran !== 'season' && seasonNumber !== undefined
  /** This season first, then the ones it's compared with */
  const compareSeasons = seasonMode ? [seasonNumber!, ...shownVs] : []
  const nvdaOn = showNvda

  const source = useMemo(() => {
    const pool = seasonMode
      ? allMatches.filter(m => compareSeasons.includes(m.seasonNumber ?? 1))
      : gran === 'season' || range !== 'season' ? allMatches : matches
    if (trackingStart === null) return []
    let from = trackingStart
    let to = Infinity
    if (!seasonMode && gran !== 'season' && range === 'custom') {
      from = Math.max(from, fromInputDate(customFrom).getTime())
      to = fromInputDate(customTo).getTime() + DAY_MS
    }
    return pool.filter(m => {
      const t = new Date(m.createdAt).getTime()
      return t >= from && t < to
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gran, matches, allMatches, seasonMode, compareSeasons.join(','), range, customFrom, customTo, trackingStart])

  const nameOf = useMemo(() => new Map(players.map(p => [p.id, p.displayName])), [players])

  const candidates = useMemo(() => {
    const ids = new Set<string>()
    for (const m of source) {
      ids.add(m.playerAId)
      ids.add(m.playerBId)
    }
    ids.delete(player.id)
    return [...ids]
      .filter(id => nameOf.has(id))
      .sort((a, b) => nameOf.get(a)!.localeCompare(nameOf.get(b)!))
  }, [source, player.id, nameOf])

  const shownIds = [player.id, ...compareIds.filter(id => candidates.includes(id))]

  const chart = useMemo(() => {
    // One line per player, or per player and season when comparing seasons
    const seriesFor = (id: string, m: Match) => (seasonMode ? `${id}|${m.seasonNumber ?? 1}` : id)
    const seriesKeys = shownIds.flatMap(id => (seasonMode ? compareSeasons.map(n => `${id}|${n}`) : [id]))
    const periods = new Map<number, string>()
    const tallies = new Map<string, Map<number, Tally>>(seriesKeys.map(k => [k, new Map()]))
    for (const m of source) {
      const { key, label } = seasonMode
        ? seasonPeriodOf(m, gran as Exclude<Granularity, 'season'>, seasonStarts.get(m.seasonNumber ?? 1)!)
        : periodOf(m, gran)
      for (const [id, isA] of [[m.playerAId, true], [m.playerBId, false]] as const) {
        const byPeriod = tallies.get(seriesFor(id, m))
        if (!byPeriod) continue
        periods.set(key, label)
        const t = byPeriod.get(key) ?? { lucky: 0, against: 0, scored: 0, conceded: 0, games: 0 }
        t.lucky += (isA ? m.playerALuckyPoints : m.playerBLuckyPoints) ?? 0
        t.against += (isA ? m.playerBLuckyPoints : m.playerALuckyPoints) ?? 0
        t.scored += isA ? m.playerAScore : m.playerBScore
        t.conceded += isA ? m.playerBScore : m.playerAScore
        t.games++
        byPeriod.set(key, t)
      }
    }
    const keys = [...periods.keys()].sort((a, b) => a - b)
    const value = (t: Tally | undefined, unlucky: boolean): number | null => {
      if (!t) return null
      const pts = unlucky ? t.against : t.lucky
      if (metric === 'count') return pts
      const base = unlucky ? t.conceded : t.scored
      return base === 0 ? 0 : Math.round((pts / base) * 1000) / 10
    }

    const datasets: Record<string, unknown>[] = []
    const slopes: { name: string; color: string; unlucky: boolean; slope: number }[] = []
    seriesKeys.forEach(seriesKey => {
      const [id, tag] = seriesKey.split('|')
      const i = shownIds.indexOf(id)
      const seasonIdx = tag ? compareSeasons.indexOf(Number(tag)) : 0
      const last = seasonIdx > 0
      const color = last ? fade(COLORS[i % COLORS.length], seasonAlpha(seasonIdx)) : COLORS[i % COLORS.length]
      const name = (nameOf.get(id) ?? '?') + (tag ? ` · S${tag}` : '')
      const byPeriod = tallies.get(seriesKey)!
      const lines: { unlucky: boolean; values: (number | null)[] }[] = [
        { unlucky: false, values: keys.map(k => value(byPeriod.get(k), false)) },
      ]
      if (showUnlucky) lines.push({ unlucky: true, values: keys.map(k => value(byPeriod.get(k), true)) })
      for (const { unlucky, values } of lines) {
        const label = unlucky ? `${name} (unlucky)` : name
        datasets.push({
          label,
          data: values,
          games: keys.map(k => byPeriod.get(k)?.games ?? 0),
          borderColor: color,
          backgroundColor: color,
          borderDash: unlucky ? [4, 4] : undefined,
          borderWidth: i === 0 && !last ? 2.5 : 2,
          pointRadius: 3,
          pointHoverRadius: 6,
          pointStyle: unlucky ? 'rectRot' : SEASON_POINTS[seasonIdx % SEASON_POINTS.length],
          spanGaps: true,
          tension: 0.25,
        })
        const t = showSlope ? trend(values) : null
        if (t) {
          slopes.push({ name: label, color, unlucky, slope: t.slope })
          datasets.push({
            label: `${label} trend`,
            data: t.line,
            isTrend: true,
            borderColor: fade(COLORS[i % COLORS.length], last ? seasonAlpha(seasonIdx) * 0.65 : 0.55),
            borderDash: [8, 5],
            borderWidth: 1.5,
            pointRadius: 0,
            pointHoverRadius: 0,
            spanGaps: true,
            tension: 0,
          })
        }
      }
    })
    let nvdaCorrelation: number | null = null
    if (nvdaOn && nvda.data) {
      const points = nvda.data.points
      const now = Date.now()
      const periodEnd = (k: number) => {
        if (gran === 'season') return seasonStarts.get(k + 1)?.getTime() ?? now
        if (gran === 'month') {
          const d = new Date(k)
          return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime()
        }
        return k + (gran === 'week' ? 7 : 1) * DAY_MS
      }
      // Season vs season: period N of each season is priced at the end of that season's own period N
      const seasonPeriodEnd = (n: number, k: number) => {
        const start = seasonStarts.get(n)!
        const day0 = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime()
        return day0 + k * SEASON_UNIT_DAYS[gran as Exclude<Granularity, 'season'>] * DAY_MS
      }
      const lines = seasonMode
        ? compareSeasons.map((n, idx) => {
            const seasonEnd = seasonStarts.get(n + 1)?.getTime() ?? now
            return {
              label: `NVDA · S${n}`,
              idx,
              closes: keys.map(k => {
                const end = seasonPeriodEnd(n, k)
                return end - DAY_MS >= seasonEnd ? null : closeAt(points, Math.min(end - 1, seasonEnd, now))
              }),
            }
          })
        : [{ label: 'NVDA', idx: 0, closes: keys.map(k => closeAt(points, Math.min(periodEnd(k) - 1, now))) }]
      for (const line of lines) {
        const color = line.idx ? fade(NVDA_COLOR, seasonAlpha(line.idx)) : NVDA_COLOR
        datasets.push({
          label: line.label,
          data: line.closes,
          isStock: true,
          yAxisID: 'nvda',
          borderColor: color,
          backgroundColor: color,
          borderWidth: 1.5,
          borderDash: line.idx ? [3, 3] : undefined,
          pointRadius: 2,
          pointStyle: SEASON_POINTS[line.idx % SEASON_POINTS.length],
          pointHoverRadius: 5,
          spanGaps: true,
          tension: 0.2,
        })
      }
      const mine = datasets[0].data as (number | null)[]
      const closes = lines[0].closes
      nvdaCorrelation = correlation(
        keys.flatMap((_, i) => (mine[i] != null && closes[i] != null ? [[mine[i]!, closes[i]!] as [number, number]] : [])),
      )
    }
    return { labels: keys.map(k => periods.get(k)!), datasets, slopes, nvdaCorrelation }
  }, [source, gran, metric, showUnlucky, showSlope, shownIds.join(','), nameOf, seasonMode, compareSeasons.join(','), seasonStarts, nvdaOn, nvda.data])

  const unit = metric === 'pct' ? '%' : ''
  const perPeriod = { day: 'day', week: 'week', month: 'month', season: 'season' }[gran]

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index' as const, intersect: false },
    plugins: {
      legend: {
        display: shownIds.length > 1 || showUnlucky || seasonMode || nvdaOn,
        labels: {
          color: '#d1d5db',
          boxWidth: 10,
          font: { size: 11 },
          filter: (item: { datasetIndex?: number }) =>
            !(chart.datasets[item.datasetIndex ?? 0] as { isTrend?: boolean }).isTrend,
        },
      },
      tooltip: {
        backgroundColor: 'rgba(30, 30, 30, 0.95)',
        titleColor: '#fff',
        bodyColor: '#e5e5e5',
        borderColor: '#444',
        borderWidth: 1,
        filter: (item: { dataset: { isTrend?: boolean }; raw: unknown }) => !item.dataset.isTrend && item.raw !== null,
        callbacks: {
          label: (ctx: { dataset: { label?: string; games?: number[]; isStock?: boolean }; dataIndex: number; raw: unknown }) => {
            if (ctx.dataset.isStock) return `${ctx.dataset.label}: $${Number(ctx.raw).toFixed(2)}`
            const games = ctx.dataset.games?.[ctx.dataIndex] ?? 0
            return `${ctx.dataset.label}: ${ctx.raw}${unit} (${games} game${games === 1 ? '' : 's'})`
          },
        },
      },
    },
    scales: {
      x: {
        ticks: { color: '#9ca3af', maxRotation: 45, autoSkip: true, maxTicksLimit: 10 },
        grid: { color: 'rgba(75, 75, 75, 0.3)' },
      },
      y: {
        beginAtZero: true,
        ticks: { color: '#9ca3af', callback: (v: number | string) => `${v}${unit}` },
        grid: { color: 'rgba(75, 75, 75, 0.3)' },
      },
      nvda: {
        display: nvdaOn && !!nvda.data,
        position: 'right' as const,
        ticks: { color: NVDA_COLOR, callback: (v: number | string) => `$${Math.round(Number(v))}` },
        grid: { drawOnChartArea: false },
      },
    },
  }

  const toggleCompare = (id: string) =>
    setCompareIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : prev.length >= MAX_COMPARE ? prev : [...prev, id],
    )

  const pill = (on: boolean) =>
    `px-3 py-1 text-xs rounded-lg transition-colors ${on ? 'bg-accent text-white' : 'bg-background text-gray-400 hover:text-white'}`

  const hasData = chart.labels.length > 0

  return (
    <section className="mb-4">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg font-semibold text-white">
          <span className="text-yellow-400">&#9733;</span> Lucky Points
        </h2>
        <button
          onClick={() => setPicking(v => !v)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
            picking || compareIds.length
              ? 'bg-accent/10 border-accent/40 text-white'
              : 'bg-background-light border-background-lighter text-gray-400 hover:text-white hover:border-accent/40'
          }`}
        >
          Compare{compareIds.length ? ` (${compareIds.length})` : ''}
        </button>
      </div>
      <div className="bg-background-light rounded-2xl p-4 border border-background-lighter">
        {picking && (
          <div className="mb-3">
            <div className="text-[11px] text-gray-500 mb-1.5">Compare with up to {MAX_COMPARE} players</div>
            <div className="flex flex-wrap gap-1.5">
              {candidates.map(id => {
                const idx = shownIds.indexOf(id)
                const on = idx > 0
                return (
                  <button
                    key={id}
                    onClick={() => toggleCompare(id)}
                    disabled={!on && compareIds.length >= MAX_COMPARE}
                    className={`px-2.5 py-1 rounded-lg text-xs border transition-colors disabled:opacity-40 ${
                      on ? 'text-white' : 'bg-background border-background-lighter text-gray-300 hover:border-gray-500'
                    }`}
                    style={on ? { borderColor: COLORS[idx], backgroundColor: COLORS[idx].replace('rgb', 'rgba').replace(')', ', 0.15)') } : undefined}
                  >
                    {nameOf.get(id)}
                  </button>
                )
              })}
              {candidates.length === 0 && <span className="text-xs text-gray-500">No one else has games in this range.</span>}
            </div>
          </div>
        )}

        <div className="flex gap-1 p-1 bg-background rounded-lg mb-2">
          {(['day', 'week', 'month', 'season'] as const).map(g => (
            <button
              key={g}
              onClick={() => setGran(g)}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                gran === g ? 'bg-accent text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              {g}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap justify-center gap-1.5 mb-3">
          <button onClick={() => setMetric('pct')} className={pill(metric === 'pct')}>% of points</button>
          <button onClick={() => setMetric('count')} className={pill(metric === 'count')}>Total</button>
          <button onClick={() => setShowUnlucky(v => !v)} className={pill(showUnlucky)}>Unlucky</button>
          <button onClick={() => setShowSlope(v => !v)} className={pill(showSlope)}>Slope</button>
          <NvdaToggle on={showNvda} onToggle={() => setShowNvda(v => !v)} data={nvda.data} error={nvda.error} />
        </div>
        {gran !== 'season' && (
          <div className="flex flex-wrap justify-center gap-1.5 mb-3">
            <button
              onClick={() => { setRange('season'); setVsSeasons([]) }}
              className={pill(!seasonMode && range === 'season')}
            >
              {seasonNumber !== undefined ? `Season ${seasonNumber}` : 'This range'}
            </button>
            <button
              onClick={() => { setRange('all'); setVsSeasons([]) }}
              className={pill(!seasonMode && range === 'all')}
            >
              All time
            </button>
            <button
              onClick={() => { setRange('custom'); setVsSeasons([]) }}
              className={pill(!seasonMode && range === 'custom')}
            >
              Custom
            </button>
            {previousSeasons.map(n => (
              <button
                key={n}
                onClick={() => setVsSeasons(prev => (prev.includes(n) ? prev.filter(x => x !== n) : [...prev, n]))}
                className={pill(shownVs.includes(n))}
              >
                vs S{n}
              </button>
            ))}
          </div>
        )}
        {gran !== 'season' && !seasonMode && range === 'custom' && (
          <div className="flex items-end gap-2 mb-3">
            <label className="flex-1 min-w-0">
              <span className="block text-[11px] text-gray-500 mb-1">From</span>
              <input
                type="date"
                value={customFrom}
                max={customTo}
                onChange={e => e.target.value && setCustomFrom(e.target.value)}
                className="w-full bg-background border border-background-lighter rounded-lg px-2 py-1.5 text-white text-xs focus:outline-none focus:border-accent/60"
              />
            </label>
            <span className="pb-2 text-gray-500">–</span>
            <label className="flex-1 min-w-0">
              <span className="block text-[11px] text-gray-500 mb-1">To</span>
              <input
                type="date"
                value={customTo}
                min={customFrom}
                max={toInputDate(new Date())}
                onChange={e => e.target.value && setCustomTo(e.target.value)}
                className="w-full bg-background border border-background-lighter rounded-lg px-2 py-1.5 text-white text-xs focus:outline-none focus:border-accent/60"
              />
            </label>
          </div>
        )}

        <div className="h-56">
          {hasData ? (
            <Line data={{ labels: chart.labels, datasets: chart.datasets as never[] }} options={options as never} />
          ) : (
            <div className="h-full flex items-center justify-center text-gray-500 text-sm">No lucky points recorded in this range</div>
          )}
        </div>

        <p className="mt-2 text-[11px] text-gray-500 text-center">
          {metric === 'pct'
            ? 'Lucky points as a share of points scored'
            : `Lucky points per ${perPeriod}`}
          {showUnlucky && (metric === 'pct' ? ' · unlucky = opponents’ lucky points as a share of points conceded' : ' · unlucky = lucky points opponents got against them')}
          {gran === 'season' && ' · season view covers every season'}
          {!seasonMode && range === 'all' && gran !== 'season' && ' · every season since lucky points were tracked'}
          {!seasonMode && range === 'custom' && gran !== 'season' && ` · ${fromInputDate(customFrom).toLocaleDateString()} – ${fromInputDate(customTo).toLocaleDateString()}`}
          {seasonMode && ` · Season ${compareSeasons.join(' vs Season ')}, lined up by ${perPeriod} of the season${gran === 'month' ? ' (30-day blocks)' : ''}`}
          {seasonMode && nvdaOn && ' · each NVDA line is priced on that season’s own dates'}
        </p>

        {nvdaOn && chart.nvdaCorrelation != null && (
          <div className="mt-2 text-center text-xs">
            <span className="text-gray-400">{player.displayName}’s luck vs NVDA: </span>
            <span className="font-semibold text-white">{chart.nvdaCorrelation.toFixed(2)}</span>
            <span className="text-gray-500"> · {describeCorrelation(chart.nvdaCorrelation).replace('moves', 'luck moves')}</span>
          </div>
        )}

        {showSlope && chart.slopes.length > 0 && (
          <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs">
            {chart.slopes.map(s => {
              // Rising lucky is good, rising unlucky is bad
              const good = s.unlucky ? s.slope < 0 : s.slope > 0
              const flat = Math.abs(s.slope) < 0.05
              return (
                <span key={s.name} className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.color }} />
                  <span className="text-gray-400">{s.name}:</span>
                  <span className={`font-semibold ${flat ? 'text-gray-300' : good ? 'text-success' : 'text-error'}`}>
                    {s.slope > 0 ? '+' : ''}{s.slope.toFixed(1)}{unit}/{perPeriod}
                  </span>
                </span>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
