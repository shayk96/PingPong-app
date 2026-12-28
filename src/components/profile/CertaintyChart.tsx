import { useMemo, useState } from 'react'
import { Chart as ChartJS, LinearScale, PointElement, LineElement, Filler, Tooltip, Legend } from 'chart.js'
import { Line } from 'react-chartjs-2'
import { replayCertainty, chanceStronger, GLICKO_FROM_SEASON } from '../../lib/glicko'
import { isRetiredIn } from '../../lib/seasons'
import type { Match, User } from '../../types'

ChartJS.register(LinearScale, PointElement, LineElement, Filler, Tooltip, Legend)

const MAIN = { line: 'rgb(249, 115, 22)', fill: 'rgba(249, 115, 22, 0.18)', band: 'rgba(249, 115, 22, 0.35)' }
const COMPARE_COLORS = ['59, 130, 246', '34, 197, 94', '168, 85, 247', '236, 72, 153', '234, 179, 8'].map(rgb => ({
  line: `rgb(${rgb})`,
  fill: `rgba(${rgb}, 0.12)`,
  band: `rgba(${rgb}, 0.28)`,
}))
const MAX_COMPARE = COMPARE_COLORS.length
const SAMPLES = 120

function pdf(x: number, mu: number, sigma: number): number {
  return Math.exp(-((x - mu) ** 2) / (2 * sigma * sigma)) / (sigma * Math.sqrt(2 * Math.PI))
}

function certaintyLabel(rd: number): { text: string; color: string } {
  if (rd <= 60) return { text: 'High', color: 'text-success' }
  if (rd <= 80) return { text: 'Medium', color: 'text-yellow-400' }
  return { text: 'Low', color: 'text-error' }
}

const LEAGUE_PALETTE = [
  '#f97316', '#3b82f6', '#22c55e', '#eab308', '#a855f7', '#ec4899',
  '#14b8a6', '#ef4444', '#84cc16', '#06b6d4', '#f43f5e', '#8b5cf6',
]

export function LeagueCertaintyChart({
  players,
  allMatches,
  currentSeasonNumber,
}: {
  players: User[]
  allMatches: Match[]
  currentSeasonNumber: number | undefined
}) {
  const season = currentSeasonNumber ?? 1
  const tracker = useMemo(() => replayCertainty(allMatches, season), [allMatches, season])
  if (players.length === 0) return null

  const now = Date.now()
  const shown = [...players]
    .sort((a, b) => b.eloRating - a.eloRating)
    .map((user, i) => ({ user, rd: Math.round(tracker.rdAt(user.id, now)), color: LEAGUE_PALETTE[i % LEAGUE_PALETTE.length] }))

  const lo = Math.min(...shown.map(s => s.user.eloRating - 3 * s.rd))
  const hi = Math.max(...shown.map(s => s.user.eloRating + 3 * s.rd))
  const xs = Array.from({ length: SAMPLES * 2 + 1 }, (_, i) => lo + ((hi - lo) * i) / (SAMPLES * 2))

  const datasets = shown.map(({ user, rd, color }) => ({
    label: `${user.displayName} ${user.eloRating} ±${rd}`,
    data: xs.map(x => ({ x, y: pdf(x, user.eloRating, rd) })),
    borderColor: color,
    backgroundColor: `${color}1f`,
    borderWidth: 2,
    fill: 'origin' as const,
    pointRadius: 0,
    tension: 0.3,
  }))

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false as const,
    plugins: {
      legend: {
        display: true,
        position: 'bottom' as const,
        labels: { color: '#d1d5db', boxWidth: 10, boxHeight: 10, font: { size: 11 } },
      },
      tooltip: { enabled: false },
    },
    scales: {
      x: {
        type: 'linear' as const,
        min: lo,
        max: hi,
        ticks: { color: '#9ca3af', maxTicksLimit: 8, callback: (v: number | string) => Math.round(Number(v)) },
        grid: { color: 'rgba(75, 75, 75, 0.3)' },
      },
      y: { display: false, beginAtZero: true },
    },
  }

  return (
    <section className="mb-4">
      <h2 className="text-lg font-semibold text-white mb-3">League Certainty</h2>
      <div className="bg-background-light rounded-2xl p-4 border border-background-lighter">
        <div className="h-72">
          <Line data={{ datasets: datasets as never[] }} options={options as never} />
        </div>
        <p className="mt-3 text-[11px] text-gray-500 text-center leading-relaxed">
          Each curve is a player's rating (the peak) and how sure we are of it (the width). Overlapping curves mean
          the gap between those players isn't clear yet. Tap a name to hide or show it.
        </p>
      </div>
    </section>
  )
}

export function CertaintyChart({
  player,
  players,
  allMatches,
  currentSeasonNumber,
}: {
  player: User
  players: User[]
  allMatches: Match[]
  currentSeasonNumber: number | undefined
}) {
  const [compareIds, setCompareIds] = useState<string[]>([])
  const season = currentSeasonNumber ?? 1
  const tracker = useMemo(() => replayCertainty(allMatches, season), [allMatches, season])
  const now = Date.now()
  const rdOf = (id: string) => Math.round(tracker.rdAt(id, now))

  const candidates = useMemo(() => {
    const inSeason = new Set<string>()
    for (const m of allMatches) {
      if ((m.seasonNumber ?? 1) !== season) continue
      inSeason.add(m.playerAId)
      inSeason.add(m.playerBId)
    }
    return players
      .filter(p => p.id !== player.id && inSeason.has(p.id) && !isRetiredIn(p, season))
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
  }, [players, allMatches, season, player.id])

  const others = compareIds.flatMap(id => candidates.filter(p => p.id === id))
  const shown = [
    { user: player, rd: rdOf(player.id), colors: MAIN },
    ...others.map((user, i) => ({ user, rd: rdOf(user.id), colors: COMPARE_COLORS[i % COMPARE_COLORS.length] })),
  ]

  const lo = Math.min(...shown.map(s => s.user.eloRating - 3.5 * s.rd))
  const hi = Math.max(...shown.map(s => s.user.eloRating + 3.5 * s.rd))
  const xs = Array.from({ length: SAMPLES + 1 }, (_, i) => lo + ((hi - lo) * i) / SAMPLES)

  const datasets = shown.flatMap(({ user, rd, colors }) => {
    const mu = user.eloRating
    const curve = xs.map(x => ({ x, y: pdf(x, mu, rd) }))
    return [
      {
        label: `${user.displayName} 95% range`,
        data: curve.map(p => ({ x: p.x, y: Math.abs(p.x - mu) <= 1.96 * rd ? p.y : null })),
        borderWidth: 0,
        backgroundColor: colors.band,
        fill: 'origin' as const,
        pointRadius: 0,
        spanGaps: false,
        tension: 0.3,
      },
      {
        label: user.displayName,
        data: curve,
        borderColor: colors.line,
        backgroundColor: colors.fill,
        borderWidth: 2,
        fill: 'origin' as const,
        pointRadius: 0,
        tension: 0.3,
      },
    ]
  })

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false as const,
    plugins: { legend: { display: false }, tooltip: { enabled: false } },
    scales: {
      x: {
        type: 'linear' as const,
        min: lo,
        max: hi,
        ticks: { color: '#9ca3af', maxTicksLimit: 8, callback: (v: number | string) => Math.round(Number(v)) },
        grid: { color: 'rgba(75, 75, 75, 0.3)' },
      },
      y: { display: false, beginAtZero: true },
    },
  }

  const me = shown[0]
  const certainty = certaintyLabel(me.rd)
  const beforeGlicko = season < GLICKO_FROM_SEASON

  return (
    <section className="mb-4">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg font-semibold text-white">Rating Certainty</h2>
        <select
          value=""
          onChange={e => {
            const id = e.target.value
            if (id) setCompareIds(prev => (prev.includes(id) || prev.length >= MAX_COMPARE ? prev : [...prev, id]))
          }}
          disabled={compareIds.length >= MAX_COMPARE}
          className="px-2 py-1.5 rounded-lg bg-background-light border border-background-lighter text-gray-300 text-xs focus:outline-none focus:ring-1 focus:ring-accent/50 disabled:opacity-50"
        >
          <option value="">{compareIds.length >= MAX_COMPARE ? `Up to ${MAX_COMPARE} players` : compareIds.length ? '+ Add player…' : 'Compare with…'}</option>
          {candidates.filter(p => !compareIds.includes(p.id)).map(p => <option key={p.id} value={p.id}>{p.displayName}</option>)}
        </select>
      </div>
      <div className="bg-background-light rounded-2xl p-4 border border-background-lighter">
        {others.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-3">
            {shown.slice(1).map(s => (
              <button
                key={s.user.id}
                onClick={() => setCompareIds(prev => prev.filter(id => id !== s.user.id))}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border text-white"
                style={{ borderColor: s.colors.line, backgroundColor: s.colors.fill }}
                aria-label={`Stop comparing with ${s.user.displayName}`}
              >
                {s.user.displayName} <span className="text-gray-400">✕</span>
              </button>
            ))}
            {others.length > 1 && (
              <button onClick={() => setCompareIds([])} className="px-2 py-1 text-xs text-gray-400 hover:text-white">
                Clear
              </button>
            )}
          </div>
        )}
        <div className="flex items-baseline justify-between gap-2 mb-2">
          <div>
            <span className="font-display font-bold text-2xl text-white">{me.user.eloRating}</span>
            <span className="text-gray-400 text-sm ml-1">±{me.rd}</span>
          </div>
          <div className="text-xs text-gray-400">
            Certainty: <span className={`font-semibold ${certainty.color}`}>{certainty.text}</span>
          </div>
        </div>

        <div className="h-40">
          <Line data={{ datasets: datasets as never[] }} options={options as never} />
        </div>

        <div className="mt-2 space-y-1 text-xs text-center">
          {shown.map(s => (
            <div key={s.user.id} className="text-gray-400">
              <span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ backgroundColor: s.colors.line }} />
              {s.user.displayName}: 95% sure the true level is{' '}
              <span className="text-white font-medium">
                {Math.round(s.user.eloRating - 1.96 * s.rd)}–{Math.round(s.user.eloRating + 1.96 * s.rd)}
              </span>
            </div>
          ))}
          {shown.slice(1).map(s => (
            <div key={`vs-${s.user.id}`} className="pt-1 text-sm">
              <span className="text-gray-400">Chance {player.displayName} is stronger than {s.user.displayName}: </span>
              <span className="font-bold" style={{ color: s.colors.line }}>
                {Math.round(chanceStronger(player.eloRating, me.rd, s.user.eloRating, s.rd) * 100)}%
              </span>
            </div>
          ))}
        </div>

        <p className="mt-3 text-[11px] text-gray-500 text-center leading-relaxed">
          A narrow curve means we're sure of your level. Every game makes it narrower; time away widens it.
          {beforeGlicko
            ? ` From Season ${GLICKO_FROM_SEASON} it decides how much each game moves you — sure players move less.`
            : ' Sure players move less per game; unsure ones move more.'}
        </p>
      </div>
    </section>
  )
}
