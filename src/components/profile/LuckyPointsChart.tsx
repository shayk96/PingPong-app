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
import type { Match, User } from '../../types'

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend)

type Granularity = 'day' | 'week' | 'month' | 'season'
type Metric = 'pct' | 'count'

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
}: {
  player: User
  players: User[]
  /** Matches in the page's season scope, used for day/week/month */
  matches: Match[]
  /** Full history, used for the per-season view */
  allMatches: Match[]
}) {
  const [gran, setGran] = useState<Granularity>('week')
  const [metric, setMetric] = useState<Metric>('pct')
  const [showUnlucky, setShowUnlucky] = useState(false)
  const [showSlope, setShowSlope] = useState(false)
  const [compareIds, setCompareIds] = useState<string[]>([])
  const [picking, setPicking] = useState(false)

  const source = useMemo(() => {
    const pool = gran === 'season' ? allMatches : matches
    const start = luckyTrackingStart(allMatches)
    return start === null ? [] : pool.filter(m => new Date(m.createdAt).getTime() >= start)
  }, [gran, matches, allMatches])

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
    const periods = new Map<number, string>()
    const tallies = new Map<string, Map<number, Tally>>(shownIds.map(id => [id, new Map()]))
    for (const m of source) {
      const { key, label } = periodOf(m, gran)
      for (const [id, isA] of [[m.playerAId, true], [m.playerBId, false]] as const) {
        const byPeriod = tallies.get(id)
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
    shownIds.forEach((id, i) => {
      const color = COLORS[i % COLORS.length]
      const name = nameOf.get(id) ?? '?'
      const byPeriod = tallies.get(id)!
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
          borderWidth: i === 0 ? 2.5 : 2,
          pointRadius: 3,
          pointHoverRadius: 6,
          pointStyle: unlucky ? 'rectRot' : 'circle',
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
            borderColor: color.replace('rgb', 'rgba').replace(')', ', 0.55)'),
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
    return { labels: keys.map(k => periods.get(k)!), datasets, slopes }
  }, [source, gran, metric, showUnlucky, showSlope, shownIds.join(','), nameOf])

  const unit = metric === 'pct' ? '%' : ''
  const perPeriod = { day: 'day', week: 'week', month: 'month', season: 'season' }[gran]

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index' as const, intersect: false },
    plugins: {
      legend: {
        display: shownIds.length > 1 || showUnlucky,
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
          label: (ctx: { dataset: { label?: string; games?: number[] }; dataIndex: number; raw: unknown }) => {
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
        </div>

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
        </p>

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
