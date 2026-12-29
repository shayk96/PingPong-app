/**
 * Player Profile page
 * Detailed view of a player's stats, ELO graph, opponent breakdown, and match history
 */

import { useState, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  TimeScale,
  Filler,
} from 'chart.js'
import 'chartjs-adapter-date-fns'
import zoomPlugin from 'chartjs-plugin-zoom'
import { Line } from 'react-chartjs-2'
import { usePlayers } from '../hooks/usePlayers'
import { useMatches } from '../hooks/useMatches'
import { usePlayerStats, useLeaderboard } from '../hooks/useStats'
import { fetchEloHistory, EloHistoryEntry, renamePlayer } from '../lib/api'
import { getRatingTier, formatEloDelta } from '../lib/elo'
import { Button, Input, Modal } from '../components/ui'
import { EloGraphModal } from '../components/graph/EloGraphModal'
import { computeH2HStats } from '../lib/streaks'
import { computeEloPeriodRecords, type PeriodRecord } from '../lib/records'
import { useSeason } from '../hooks/useSeason'
import {
  filterBySeason,
  knownSeasonNumbers,
  allSeasonMedals,
  matchSeason,
  seasonStandings,
  PODIUM_MEDALS,
  type PodiumRank,
  type SeasonFilterValue,
} from '../lib/seasons'
import { SeasonFilter } from '../components/season/SeasonFilter'
import { SeasonMedals } from '../components/season/SeasonBadgePill'
import { LuckyPointsChart } from '../components/profile/LuckyPointsChart'
import { CertaintyChart } from '../components/profile/CertaintyChart'
import { NvdaToggle } from '../components/profile/NvdaToggle'
import { NVDA_COLOR, closeAt, correlation, describeCorrelation, useNvda } from '../lib/nvda'

const DAY_MS = 24 * 60 * 60 * 1000

function toInputDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function fromInputDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

function formatStreakDates(start: Date | null, end: Date | null): string {
  if (!start) return ''
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }
  const s = start.toLocaleDateString('en-US', opts)
  if (!end || start.toDateString() === end.toDateString()) return s
  return `${s} – ${end.toLocaleDateString('en-US', opts)}`
}

function shortDate(d: Date): string {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' })
}

/** A single comparison row in the head-to-head stats block. */
function H2HStatRow({ label, left, right }: { label: string; left: ReactNode; right: ReactNode }) {
  return (
    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 py-1.5 border-t border-background-lighter/50">
      <div className="text-left text-sm text-gray-200">{left}</div>
      <div className="text-[10px] uppercase tracking-wide text-gray-500 text-center px-1">{label}</div>
      <div className="text-right text-sm text-gray-200">{right}</div>
    </div>
  )
}

// Register Chart.js components
ChartJS.register(
  CategoryScale,
  TimeScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler,
  zoomPlugin
)

export default function PlayerProfile() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { players, loading: playersLoading, retirePlayer, deletePlayer } = usePlayers()
  const [reactivating, setReactivating] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const { matches: allMatches, loading: matchesLoading } = useMatches()
  const { currentSeason, pastSeasons } = useSeason()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawSeasonParam = searchParams.get('season')
  const seasonParam = Number(rawSeasonParam)
  // No ?season= means the current season; "all" has to be asked for explicitly
  const season: SeasonFilterValue =
    rawSeasonParam === 'all' ? 'all'
    : Number.isInteger(seasonParam) && seasonParam > 0 ? seasonParam
    : currentSeason?.seasonNumber ?? 'all'
  const setSeason = (value: SeasonFilterValue) => {
    const next = new URLSearchParams(searchParams)
    if (value === currentSeason?.seasonNumber) next.delete('season')
    else next.set('season', String(value))
    setSearchParams(next, { replace: true })
  }
  const allSeasons = useMemo(
    () => (currentSeason ? [currentSeason, ...pastSeasons] : pastSeasons),
    [currentSeason, pastSeasons],
  )
  const seasonNumbers = useMemo(() => knownSeasonNumbers(allSeasons, allMatches), [allSeasons, allMatches])
  // Everything below reads the season-scoped list; the global rank stays on all matches
  const matches = useMemo(() => filterBySeason(allMatches, season), [allMatches, season])
  const [eloHistory, setEloHistory] = useState<EloHistoryEntry[]>([])
  const [eloLoading, setEloLoading] = useState(true)
  const [isEditing, setIsEditing] = useState(false)
  const [editName, setEditName] = useState('')
  const [editError, setEditError] = useState('')
  const [editSaving, setEditSaving] = useState(false)
  const [showCompareModal, setShowCompareModal] = useState(false)
  const [graphRange, setGraphRange] = useState<'all' | '7d' | '30d' | '90d' | 'custom'>('all')
  const [rangeFrom, setRangeFrom] = useState<Date>(() => new Date(Date.now() - 30 * 24 * 60 * 60 * 1000))
  const [rangeTo, setRangeTo] = useState<Date>(() => new Date())
  const [showSlope, setShowSlope] = useState(false)
  const [showNvda, setShowNvda] = useState(false)
  const nvda = useNvda(true)
  const [gamesModal, setGamesModal] = useState<{
    title: string
    subtitle: string
    matchIds: string[]
    tone: 'success' | 'error'
  } | null>(null)
  const [h2hOpponent, setH2hOpponent] = useState<{ id: string; name: string } | null>(null)
  const [h2hRange, setH2hRange] = useState<'all' | '1d' | '7d' | '30d' | 'custom'>('all')
  const [h2hFrom, setH2hFrom] = useState<Date>(() => new Date(Date.now() - 30 * 24 * 60 * 60 * 1000))
  const [h2hTo, setH2hTo] = useState<Date>(() => new Date())
  const editInputRef = useRef<HTMLInputElement>(null)
  const chartRef = useRef<any>(null)

  const player = useMemo(() => players.find(p => p.id === id), [players, id])
  const stats = usePlayerStats(id || '', matches, players)
  const leaderboard = useLeaderboard(players, allMatches, true, currentSeason?.seasonNumber)

  const rank = useMemo(() => {
    const entry = leaderboard.find(e => e.user.id === id)
    return entry?.rank || 0
  }, [leaderboard, id])

  const seasonMedals = useMemo(
    () => (id ? allSeasonMedals(pastSeasons, allMatches).get(id) : undefined),
    [pastSeasons, allMatches, id],
  )

  // How this player finished the selected (completed) season
  const seasonFinish = useMemo(() => {
    if (season === 'all' || !id) return null
    const s = pastSeasons.find(p => p.seasonNumber === season)
    if (!s) return null
    return seasonStandings(s, allMatches).find(p => p.playerId === id) ?? null
  }, [season, pastSeasons, allMatches, id])

  // How this player finished the most recently completed season
  const lastSeasonFinish = useMemo(() => {
    if (!id || pastSeasons.length === 0) return null
    const last = pastSeasons.reduce((a, b) => (b.seasonNumber > a.seasonNumber ? b : a))
    const entry = seasonStandings(last, allMatches).find(p => p.playerId === id)
    return entry ? { ...entry, seasonNumber: last.seasonNumber } : null
  }, [pastSeasons, allMatches, id])

  // Load ELO history
  useEffect(() => {
    if (!id) return
    setEloLoading(true)
    fetchEloHistory([id])
      .then(setEloHistory)
      .catch(console.error)
      .finally(() => setEloLoading(false))
  }, [id])

  // Player's matches sorted newest first
  const playerMatches = useMemo(() => {
    if (!id) return []
    const playerMap = new Map(players.map(p => [p.id, p]))
    return matches
      .filter(m => m.playerAId === id || m.playerBId === id)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(m => ({
        ...m,
        opponent: playerMap.get(m.playerAId === id ? m.playerBId : m.playerAId),
        isWin: m.winnerId === id,
        playerScore: m.playerAId === id ? m.playerAScore : m.playerBScore,
        opponentScore: m.playerAId === id ? m.playerBScore : m.playerAScore,
        eloDelta: m.winnerId === id ? m.winnerEloDelta : m.loserEloDelta,
        playerLucky: m.playerAId === id ? (m.playerALuckyPoints || 0) : (m.playerBLuckyPoints || 0),
        opponentLucky: m.playerAId === id ? (m.playerBLuckyPoints || 0) : (m.playerALuckyPoints || 0),
      }))
  }, [id, matches, players])

  // Head-to-head games vs the selected opponent, filtered by the chosen date range
  const h2hMatches = useMemo(() => {
    if (!h2hOpponent) return []
    let list = playerMatches.filter(m => m.opponent?.id === h2hOpponent.id)
    if (h2hRange === 'custom') {
      const start = new Date(h2hFrom.getFullYear(), h2hFrom.getMonth(), h2hFrom.getDate()).getTime()
      const end = new Date(h2hTo.getFullYear(), h2hTo.getMonth(), h2hTo.getDate(), 23, 59, 59, 999).getTime()
      list = list.filter(m => m.createdAt.getTime() >= start && m.createdAt.getTime() <= end)
    } else if (h2hRange !== 'all') {
      const days = h2hRange === '1d' ? 1 : h2hRange === '7d' ? 7 : 30
      const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
      list = list.filter(m => m.createdAt.getTime() >= cutoff)
    }
    return list
  }, [h2hOpponent, playerMatches, h2hRange, h2hFrom, h2hTo])

  const h2hRecord = useMemo(() => {
    const wins = h2hMatches.filter(m => m.isWin).length
    return { wins, losses: h2hMatches.length - wins, total: h2hMatches.length }
  }, [h2hMatches])

  // All-time head-to-head analytics (independent of the date filter)
  const h2hStats = useMemo(() => {
    if (!h2hOpponent || !id) return null
    return computeH2HStats(matches, id, player?.displayName || 'You', h2hOpponent.id, h2hOpponent.name)
  }, [matches, id, player?.displayName, h2hOpponent])

  // Best ELO gain per day / week / month (all-time personal records)
  const eloRecords = useMemo(
    () => (id ? computeEloPeriodRecords(matches, id) : { bestDay: null, bestWeek: null, bestMonth: null }),
    [matches, id]
  )

  // Games behind whichever record/streak the user opened, in chronological order
  const modalGames = useMemo(() => {
    if (!gamesModal) return []
    const ids = new Set(gamesModal.matchIds)
    return playerMatches
      .filter(m => ids.has(m.id))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  }, [gamesModal, playerMatches])

  // Recent form (last 10)
  const recentForm = useMemo(() => {
    return playerMatches.slice(0, 10).reverse()
  }, [playerMatches])

  // Best / worst matchup
  const bestMatchup = useMemo(() => {
    if (stats.opponentStats.length === 0) return null
    return [...stats.opponentStats]
      .filter(s => s.wins + s.losses >= 2)
      .sort((a, b) => {
        const aRate = a.wins / (a.wins + a.losses)
        const bRate = b.wins / (b.wins + b.losses)
        return bRate - aRate
      })[0] || null
  }, [stats.opponentStats])

  const worstMatchup = useMemo(() => {
    if (stats.opponentStats.length === 0) return null
    return [...stats.opponentStats]
      .filter(s => s.wins + s.losses >= 2)
      .sort((a, b) => {
        const aRate = a.wins / (a.wins + a.losses)
        const bRate = b.wins / (b.wins + b.losses)
        return aRate - bRate
      })[0] || null
  }, [stats.opponentStats])

  // Average score margin
  const avgMargin = useMemo(() => {
    const wins = playerMatches.filter(m => m.isWin)
    if (wins.length === 0) return 0
    const totalMargin = wins.reduce((sum, m) => sum + (m.playerScore - m.opponentScore), 0)
    return Math.round((totalMargin / wins.length) * 10) / 10
  }, [playerMatches])

  // Average lucky points per game — only count games since lucky tracking began
  const avgLucky = useMemo(() => {
    if (playerMatches.length === 0) return 0
    // Find earliest match (any player, any season) with lucky points
    const allSorted = [...allMatches].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    const firstLucky = allSorted.find(m =>
      (m.playerALuckyPoints || 0) > 0 || (m.playerBLuckyPoints || 0) > 0
    )
    if (!firstLucky) return 0
    const luckyStart = firstLucky.createdAt.getTime()
    const relevant = playerMatches.filter(m => m.createdAt.getTime() >= luckyStart)
    if (relevant.length === 0) return 0
    const totalLucky = relevant.reduce((sum, m) => sum + m.playerLucky, 0)
    return Math.round((totalLucky / relevant.length) * 100) / 100
  }, [playerMatches, allMatches])

  // 11-0 wins — detailed list with opponent + date
  const perfectWinsList = useMemo(() => {
    return playerMatches
      .filter(m => m.isWin && m.playerScore === 11 && m.opponentScore === 0)
      .map(m => ({
        opponentName: m.opponent?.displayName || 'Unknown',
        date: m.createdAt,
      }))
      .sort((a, b) => b.date.getTime() - a.date.getTime())
  }, [playerMatches])

  const startEditing = () => {
    if (!player) return
    setEditName(player.displayName)
    setEditError('')
    setIsEditing(true)
    setTimeout(() => editInputRef.current?.focus(), 50)
  }

  const cancelEditing = () => {
    setIsEditing(false)
    setEditError('')
  }

  const saveNewName = async () => {
    if (!player || !editName.trim()) return
    if (editName.trim() === player.displayName) {
      setIsEditing(false)
      return
    }
    setEditSaving(true)
    setEditError('')
    try {
      await renamePlayer(player.id, editName.trim())
      window.location.reload()
    } catch (err: any) {
      setEditError(err.message || 'Failed to rename')
    } finally {
      setEditSaving(false)
    }
  }

  // ELO history within the selected season. Match entries are matched by id;
  // baseline entries (no match) belong to whichever season window they fall in.
  const seasonEloHistory = useMemo(() => {
    if (season === 'all') return eloHistory
    const seasonOfMatch = new Map(allMatches.map(m => [m.id, matchSeason(m)]))
    const s = allSeasons.find(x => x.seasonNumber === season)
    const windowStart = s && season > 1 ? s.startedAt.getTime() : -Infinity
    const windowEnd = s?.endedAt ? s.endedAt.getTime() : Infinity
    return eloHistory.filter(entry => {
      if (entry.matchId) return seasonOfMatch.get(entry.matchId) === season
      const t = new Date(entry.timestamp).getTime()
      return t >= windowStart && t <= windowEnd
    })
  }, [eloHistory, season, allMatches, allSeasons])

  // ELO chart data — grouped by day (last game per day), x-axis is date
  const chartData = useMemo(() => {
    if (seasonEloHistory.length === 0) return { datasets: [] }

    const sorted = [...seasonEloHistory].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    )

    const dayGroups = new Map<string, { date: Date; eloRating: number }>()
    sorted.forEach((entry) => {
      const d = new Date(entry.timestamp)
      const dayKey = d.toDateString()
      dayGroups.set(dayKey, { date: d, eloRating: entry.eloRating })
    })

    let data = Array.from(dayGroups.values()).map(p => ({
      x: p.date,
      y: p.eloRating,
    }))

    // Filter to the selected date range (trend recomputes over the visible points)
    if (graphRange === 'custom') {
      const start = new Date(rangeFrom.getFullYear(), rangeFrom.getMonth(), rangeFrom.getDate()).getTime()
      const end = new Date(rangeTo.getFullYear(), rangeTo.getMonth(), rangeTo.getDate(), 23, 59, 59, 999).getTime()
      data = data.filter(p => p.x.getTime() >= start && p.x.getTime() <= end)
    } else if (graphRange !== 'all') {
      const days = graphRange === '7d' ? 7 : graphRange === '30d' ? 30 : 90
      const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
      data = data.filter(p => p.x.getTime() >= cutoff)
    }

    const datasets: { data: { x: Date; y: number }[]; [key: string]: unknown }[] = [{
      label: 'ELO Rating',
      data,
      borderColor: 'rgb(249, 115, 22)',
      backgroundColor: 'rgba(249, 115, 22, 0.1)',
      tension: 0.3,
      pointRadius: 3,
      pointHoverRadius: 6,
      fill: true,
    }]

    // Linear regression trend line (least squares over time)
    let trendSlopePerDay: number | null = null
    if (data.length >= 2) {
      const n = data.length
      const xs = data.map(p => p.x.getTime())
      const ys = data.map(p => p.y)
      const meanX = xs.reduce((s, v) => s + v, 0) / n
      const meanY = ys.reduce((s, v) => s + v, 0) / n
      let num = 0
      let den = 0
      for (let i = 0; i < n; i++) {
        num += (xs[i] - meanX) * (ys[i] - meanY)
        den += (xs[i] - meanX) ** 2
      }
      const slope = den === 0 ? 0 : num / den
      trendSlopePerDay = slope * 24 * 60 * 60 * 1000
      const intercept = meanY - slope * meanX
      const trendData = [
        { x: data[0].x, y: Math.round(slope * xs[0] + intercept) },
        { x: data[n - 1].x, y: Math.round(slope * xs[n - 1] + intercept) },
      ]
      const trendUp = slope >= 0
      datasets.push({
        label: 'Trend',
        data: trendData,
        borderColor: trendUp ? 'rgba(34, 197, 94, 0.7)' : 'rgba(239, 68, 68, 0.7)',
        borderDash: [6, 6],
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 0,
        fill: false,
        tension: 0,
      })
    }

    let nvdaCorrelation: number | null = null
    if (showNvda && nvda.data && data.length > 0) {
      const from = data[0].x.getTime() - DAY_MS
      const to = data[data.length - 1].x.getTime() + DAY_MS
      datasets.push({
        label: 'NVDA',
        data: nvda.data.points.filter(p => p.t >= from && p.t <= to).map(p => ({ x: new Date(p.t), y: p.c })),
        yAxisID: 'nvda',
        borderColor: NVDA_COLOR,
        backgroundColor: NVDA_COLOR,
        borderWidth: 1.5,
        pointRadius: 0,
        pointHoverRadius: 4,
        fill: false,
        tension: 0.2,
      })
      const points = nvda.data.points
      nvdaCorrelation = correlation(data.flatMap(p => {
        const c = closeAt(points, p.x.getTime())
        return c === null ? [] : [[p.y, c] as [number, number]]
      }))
    }

    return { datasets, trendSlopePerDay, nvdaCorrelation }
  }, [seasonEloHistory, graphRange, rangeFrom, rangeTo, showNvda, nvda.data])

  // Extend the x-axis a little past the first/last points so edge markers aren't clipped
  const xBounds = useMemo(() => {
    const pts = chartData.datasets[0]?.data as { x: Date }[] | undefined
    if (!pts || pts.length === 0) return null
    const times = pts.map(p => p.x.getTime())
    const min = Math.min(...times)
    const max = Math.max(...times)
    const span = max - min || 24 * 60 * 60 * 1000
    const pad = Math.max(span * 0.04, 12 * 60 * 60 * 1000)
    return { min: min - pad, max: max + pad }
  }, [chartData])

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    layout: {
      padding: { right: 24, left: 6, top: 6, bottom: 2 },
    },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: 'rgba(30, 30, 30, 0.95)',
        titleColor: '#fff',
        bodyColor: '#e5e5e5',
        borderColor: '#444',
        borderWidth: 1,
      },
      zoom: {
        limits: {
          x: { min: 'original' as const, max: 'original' as const },
          y: { min: 'original' as const, max: 'original' as const },
        },
        pan: { enabled: true, mode: 'xy' as const },
        zoom: {
          wheel: { enabled: true },
          pinch: { enabled: true },
          mode: 'xy' as const,
        },
      },
    },
    scales: {
      x: {
        type: 'time' as const,
        ...(xBounds ? { min: xBounds.min, max: xBounds.max } : {}),
        time: {
          displayFormats: { day: 'MMM d', week: 'MMM d', month: 'MMM yyyy' },
          tooltipFormat: 'MMM d, yyyy',
        },
        ticks: { color: '#9ca3af', maxRotation: 45, autoSkip: true, maxTicksLimit: 10 },
        grid: { color: 'rgba(75, 75, 75, 0.3)' },
      },
      y: {
        ticks: { color: '#9ca3af' },
        grid: { color: 'rgba(75, 75, 75, 0.3)' },
      },
      nvda: {
        display: showNvda && !!nvda.data,
        position: 'right' as const,
        ticks: { color: NVDA_COLOR, callback: (v: number | string) => `$${Math.round(Number(v))}` },
        grid: { drawOnChartArea: false },
      },
    }
  }

  const loading = playersLoading || matchesLoading

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary border-t-accent"></div>
      </div>
    )
  }

  if (!player) {
    return (
      <div className="p-4 max-w-lg mx-auto">
        <div className="text-center py-12">
          <div className="text-6xl mb-4">🤷</div>
          <h2 className="text-xl font-semibold text-white mb-2">Player Not Found</h2>
          <Button onClick={() => navigate('/leaderboard')} variant="primary">
            Back to Leaderboard
          </Button>
        </div>
      </div>
    )
  }

  const winRate = stats.totalGames > 0 ? Math.round((stats.wins / stats.totalGames) * 100) : 0

  return (
    <div className="p-4 max-w-lg mx-auto pb-24">
      {/* Back button */}
      <button
        onClick={() => navigate('/leaderboard')}
        className="flex items-center gap-1 text-gray-400 hover:text-white transition-colors mb-4 safe-top pt-2"
      >
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
        <span className="text-sm">Leaderboard</span>
      </button>

      {/* Player Header */}
      <div className="bg-background-light rounded-2xl p-5 border border-background-lighter mb-4">
        <div className="flex items-center justify-between">
          <div>
            {isEditing ? (
              <div>
                <div className="flex items-center gap-2">
                  <input
                    ref={editInputRef}
                    type="text"
                    value={editName}
                    onChange={e => setEditName(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') saveNewName()
                      if (e.key === 'Escape') cancelEditing()
                    }}
                    className="bg-background border border-background-lighter rounded-lg px-3 py-1.5 text-white text-lg font-bold w-40 focus:outline-none focus:border-accent"
                    disabled={editSaving}
                  />
                  <button
                    onClick={saveNewName}
                    disabled={editSaving}
                    className="p-1.5 rounded-lg bg-success/20 text-success hover:bg-success/30 transition-colors"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  </button>
                  <button
                    onClick={cancelEditing}
                    disabled={editSaving}
                    className="p-1.5 rounded-lg bg-error/20 text-error hover:bg-error/30 transition-colors"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
                {editError && <div className="text-error text-xs mt-1">{editError}</div>}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-display font-bold text-white">
                  {player.displayName}
                </h1>
                <button
                  onClick={startEditing}
                  className="p-1 rounded-lg text-gray-500 hover:text-white hover:bg-background-lighter transition-colors"
                  title="Edit name"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                  </svg>
                </button>
              </div>
            )}
            <div className="text-yellow-400 text-sm mt-0.5">
              {getRatingTier(player.eloRating)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-3xl font-display font-bold text-accent">
              {player.eloRating}
            </div>
            <div className="text-xs text-gray-400">
              Rank #{rank || '—'}
            </div>
          </div>
        </div>

        {seasonMedals && (
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            <SeasonMedals medals={seasonMedals} />
          </div>
        )}

        {player.retiredFromSeason != null && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-lg bg-gray-800/60 border border-gray-700 px-3 py-2 text-sm">
            <span className="text-gray-300">👋 Retired from Season {player.retiredFromSeason} · history kept</span>
            <button
              type="button"
              disabled={reactivating}
              onClick={async () => {
                setReactivating(true)
                try { await retirePlayer(player.id, false) } finally { setReactivating(false) }
              }}
              className="text-xs font-medium text-accent hover:underline disabled:opacity-50"
            >
              {reactivating ? 'Restoring…' : 'Bring back'}
            </button>
          </div>
        )}

        {lastSeasonFinish && (
          <div className="mt-3 pt-3 border-t border-background-lighter flex items-center justify-between text-sm">
            <span className="text-gray-400">Last season rank (Season {lastSeasonFinish.seasonNumber})</span>
            <span className="text-white font-semibold">
              {lastSeasonFinish.rank !== null
                ? `${lastSeasonFinish.rank <= 3 ? `${PODIUM_MEDALS[lastSeasonFinish.rank as PodiumRank]} ` : ''}#${lastSeasonFinish.rank}`
                : 'Provisional'}
              <span className="text-gray-500 font-normal"> · </span>
              {lastSeasonFinish.eloRating} ELO
            </span>
          </div>
        )}

        {seasonFinish && season !== lastSeasonFinish?.seasonNumber && (
          <div className="mt-3 pt-3 border-t border-background-lighter flex items-center justify-between text-sm">
            <span className="text-gray-400">Season {season} finish</span>
            <span className="text-white font-semibold">
              {seasonFinish.rank !== null
                ? `${seasonFinish.rank <= 3 ? `${PODIUM_MEDALS[seasonFinish.rank as PodiumRank]} ` : ''}#${seasonFinish.rank}`
                : 'Provisional'}
              <span className="text-gray-500 font-normal"> · </span>
              {seasonFinish.eloRating} ELO
            </span>
          </div>
        )}

        {/* Recent Form */}
        {recentForm.length > 0 && (
          <div className="mt-4 pt-4 border-t border-background-lighter">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-gray-400">Recent Form</span>
              <span className="text-xs text-gray-500">Last {recentForm.length} games</span>
            </div>
            <div className="flex gap-1.5">
              {recentForm.map((m, i) => (
                <div
                  key={m.id}
                  className={`w-7 h-7 rounded-md flex items-center justify-center text-xs font-bold ${
                    m.isWin
                      ? 'bg-success/20 text-success border border-success/30'
                      : 'bg-error/20 text-error border border-error/30'
                  }`}
                  title={`${m.isWin ? 'W' : 'L'} ${m.playerScore}-${m.opponentScore} vs ${m.opponent?.displayName || '?'}`}
                >
                  {m.isWin ? 'W' : 'L'}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <SeasonFilter
        value={season}
        onChange={setSeason}
        seasonNumbers={seasonNumbers}
        currentSeasonNumber={currentSeason?.seasonNumber}
        className="mb-4"
      />

      {/* Stats Grid */}
      <div className="grid grid-cols-3 gap-2 mb-4">
        <div className="bg-background-light rounded-xl p-3 border border-background-lighter text-center">
          <div className="text-xl font-display font-bold text-success">{stats.wins}</div>
          <div className="text-xs text-gray-400">Wins</div>
        </div>
        <div className="bg-background-light rounded-xl p-3 border border-background-lighter text-center">
          <div className="text-xl font-display font-bold text-error">{stats.losses}</div>
          <div className="text-xs text-gray-400">Losses</div>
        </div>
        <div className="bg-background-light rounded-xl p-3 border border-background-lighter text-center">
          <div className="text-xl font-display font-bold text-accent">{winRate}%</div>
          <div className="text-xs text-gray-400">Win Rate</div>
        </div>
      </div>

      {/* Secondary Stats */}
      <div className="grid grid-cols-4 gap-2 mb-4">
        <div className="bg-background-light rounded-xl p-3 border border-background-lighter text-center">
          <div className="text-xl font-display font-bold text-white">{stats.totalGames}</div>
          <div className="text-xs text-gray-400">Games</div>
        </div>
        <div className="bg-background-light rounded-xl p-3 border border-background-lighter text-center">
          <div className={`text-xl font-display font-bold ${
            stats.streakType === 'win' ? 'text-success' : stats.streakType === 'loss' ? 'text-error' : 'text-gray-400'
          }`}>
            {stats.currentStreak > 0 ? `${stats.currentStreak}${stats.streakType === 'win' ? 'W' : 'L'}` : '—'}
          </div>
          <div className="text-xs text-gray-400">Streak</div>
        </div>
        <div className="bg-background-light rounded-xl p-3 border border-background-lighter text-center">
          <div className="text-xl font-display font-bold text-white">{avgMargin}</div>
          <div className="text-xs text-gray-400">Avg Margin</div>
        </div>
        <div className="bg-background-light rounded-xl p-3 border border-background-lighter text-center">
          <div className="text-xl font-display font-bold text-yellow-400">{avgLucky}</div>
          <div className="text-xs text-gray-400">Avg Lucky</div>
        </div>
      </div>

      {/* Best streaks (all-time record) */}
      {(stats.longestWinStreak.length > 0 || stats.longestLossStreak.length > 0) && (
        <div className="grid grid-cols-2 gap-2 mb-4">
          <button
            onClick={() => stats.longestWinStreak.length > 0 && setGamesModal({
              title: '🔥 Longest Win Streak',
              subtitle: `${stats.longestWinStreak.length} wins in a row · ${formatStreakDates(stats.longestWinStreak.startDate, stats.longestWinStreak.endDate)}`,
              matchIds: stats.longestWinStreak.matchIds,
              tone: 'success',
            })}
            disabled={stats.longestWinStreak.length === 0}
            className="text-left bg-background-light rounded-xl p-3 border border-success/20 hover:border-success/50 transition-colors active:scale-[0.99] disabled:cursor-default disabled:hover:border-success/20"
          >
            <div className="flex items-center gap-1.5 mb-1">
              <span className="text-base leading-none">🔥</span>
              <span className="text-xs text-gray-400">Longest Win Streak</span>
            </div>
            <div className="text-2xl font-display font-bold text-success">
              {stats.longestWinStreak.length}
              <span className="text-sm font-medium text-gray-400 ml-1">games</span>
            </div>
            {stats.longestWinStreak.startDate && (
              <div className="text-[11px] text-gray-500 mt-0.5">
                {formatStreakDates(stats.longestWinStreak.startDate, stats.longestWinStreak.endDate)}
              </div>
            )}
          </button>
          <button
            onClick={() => stats.longestLossStreak.length > 0 && setGamesModal({
              title: '🧊 Longest Loss Streak',
              subtitle: `${stats.longestLossStreak.length} losses in a row · ${formatStreakDates(stats.longestLossStreak.startDate, stats.longestLossStreak.endDate)}`,
              matchIds: stats.longestLossStreak.matchIds,
              tone: 'error',
            })}
            disabled={stats.longestLossStreak.length === 0}
            className="text-left bg-background-light rounded-xl p-3 border border-error/20 hover:border-error/50 transition-colors active:scale-[0.99] disabled:cursor-default disabled:hover:border-error/20"
          >
            <div className="flex items-center gap-1.5 mb-1">
              <span className="text-base leading-none">🧊</span>
              <span className="text-xs text-gray-400">Longest Loss Streak</span>
            </div>
            <div className="text-2xl font-display font-bold text-error">
              {stats.longestLossStreak.length}
              <span className="text-sm font-medium text-gray-400 ml-1">games</span>
            </div>
            {stats.longestLossStreak.startDate && (
              <div className="text-[11px] text-gray-500 mt-0.5">
                {formatStreakDates(stats.longestLossStreak.startDate, stats.longestLossStreak.endDate)}
              </div>
            )}
          </button>
        </div>
      )}

      {/* Best ELO gains by period (all-time personal bests) */}
      {(eloRecords.bestDay || eloRecords.bestWeek || eloRecords.bestMonth) && (
        <div className="mb-4">
          <div className="flex items-center gap-1.5 mb-2">
            <span className="text-base leading-none">📈</span>
            <span className="text-sm font-semibold text-white">Best ELO Gain</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {([
              { key: 'day', label: 'Day', record: eloRecords.bestDay, fmt: (r: PeriodRecord) => shortDate(r.start) },
              { key: 'week', label: 'Week', record: eloRecords.bestWeek, fmt: (r: PeriodRecord) => `${shortDate(r.start)} – ${shortDate(r.end)}` },
              { key: 'month', label: 'Month', record: eloRecords.bestMonth, fmt: (r: PeriodRecord) => r.start.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) },
            ] as const).map(({ key, label, record, fmt }) => (
              <button
                key={key}
                onClick={() => record && setGamesModal({
                  title: `📈 Best ${label}`,
                  subtitle: `${formatEloDelta(record.delta)} ELO over ${record.games} game${record.games !== 1 ? 's' : ''} · ${fmt(record)}`,
                  matchIds: record.matchIds,
                  tone: record.delta >= 0 ? 'success' : 'error',
                })}
                disabled={!record}
                className="text-left bg-background-light rounded-xl p-3 border border-background-lighter hover:border-accent/50 transition-colors active:scale-[0.99] disabled:cursor-default disabled:hover:border-background-lighter"
              >
                <div className="text-xs text-gray-400 mb-0.5">{label}</div>
                <div className={`text-xl font-display font-bold ${
                  !record ? 'text-gray-500' : record.delta > 0 ? 'text-success' : record.delta < 0 ? 'text-error' : 'text-gray-300'
                }`}>
                  {record ? formatEloDelta(record.delta) : '—'}
                </div>
                {record && (
                  <div className="text-[10px] text-gray-500 mt-0.5 leading-tight">
                    {fmt(record)}
                  </div>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Perfect wins (11-0) */}
      {perfectWinsList.length > 0 && (
        <div className="mb-4 bg-background-light rounded-xl p-3 border border-accent/20">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <span className="text-lg leading-none">🔫</span>
              <span className="text-sm font-semibold text-white">11-0 Wins</span>
            </div>
            <span className="text-lg font-display font-bold text-accent">{perfectWinsList.length}</span>
          </div>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {perfectWinsList.map((w, i) => (
              <div key={i} className="flex items-center justify-between px-2 py-1.5 rounded-lg bg-background/60">
                <span className="text-sm text-gray-200 font-medium">vs {w.opponentName}</span>
                <span className="text-xs text-gray-500">
                  {w.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Best / Worst Matchup */}
      {(bestMatchup || worstMatchup) && (
        <div className="grid grid-cols-2 gap-2 mb-4">
          {bestMatchup && (
            <div className="bg-background-light rounded-xl p-3 border border-success/20">
              <div className="text-xs text-gray-400 mb-1">Best Matchup</div>
              <div className="text-sm font-semibold text-white truncate">{bestMatchup.opponentName}</div>
              <div className="text-xs text-success">
                {bestMatchup.wins}W-{bestMatchup.losses}L ({Math.round((bestMatchup.wins / (bestMatchup.wins + bestMatchup.losses)) * 100)}%)
              </div>
            </div>
          )}
          {worstMatchup && (
            <div className="bg-background-light rounded-xl p-3 border border-error/20">
              <div className="text-xs text-gray-400 mb-1">Worst Matchup</div>
              <div className="text-sm font-semibold text-white truncate">{worstMatchup.opponentName}</div>
              <div className="text-xs text-error">
                {worstMatchup.wins}W-{worstMatchup.losses}L ({Math.round((worstMatchup.wins / (worstMatchup.wins + worstMatchup.losses)) * 100)}%)
              </div>
            </div>
          )}
        </div>
      )}

      {/* ELO Graph */}
      <section className="mb-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-semibold text-white">ELO History</h2>
          <button
            onClick={() => setShowCompareModal(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-background-light border border-background-lighter text-gray-400 text-xs font-medium hover:text-white hover:border-accent/40 transition-colors"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
            </svg>
            Compare
          </button>
        </div>
        <div className="bg-background-light rounded-2xl p-4 border border-background-lighter">
          {/* Date range selector */}
          <div className="flex gap-1 p-1 bg-background rounded-lg mb-3">
            {([
              { id: 'all', label: 'All' },
              { id: '90d', label: '3M' },
              { id: '30d', label: '1M' },
              { id: '7d', label: '1W' },
              { id: 'custom', label: 'Custom' },
            ] as const).map(opt => (
              <button
                key={opt.id}
                onClick={() => setGraphRange(opt.id)}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  graphRange === opt.id ? 'bg-accent text-white' : 'text-gray-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {graphRange === 'custom' && (
            <div className="flex items-center gap-2 mb-3">
              <div className="flex-1">
                <label className="block text-[10px] uppercase tracking-wide text-gray-500 mb-1">From</label>
                <input
                  type="date"
                  value={toInputDate(rangeFrom)}
                  max={toInputDate(rangeTo)}
                  onChange={(e) => e.target.value && setRangeFrom(fromInputDate(e.target.value))}
                  className="w-full px-2 py-1.5 rounded-lg bg-background border border-background-lighter text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent/50"
                />
              </div>
              <div className="flex-1">
                <label className="block text-[10px] uppercase tracking-wide text-gray-500 mb-1">To</label>
                <input
                  type="date"
                  value={toInputDate(rangeTo)}
                  min={toInputDate(rangeFrom)}
                  onChange={(e) => e.target.value && setRangeTo(fromInputDate(e.target.value))}
                  className="w-full px-2 py-1.5 rounded-lg bg-background border border-background-lighter text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent/50"
                />
              </div>
            </div>
          )}
          <div className="h-52">
            {eloLoading ? (
              <div className="h-full flex items-center justify-center">
                <div className="animate-spin rounded-full h-8 w-8 border-2 border-accent border-t-transparent"></div>
              </div>
            ) : chartData.datasets.length > 0 && chartData.datasets[0].data.length > 1 ? (
              <Line ref={chartRef} data={chartData} options={chartOptions} />
            ) : (
              <div className="h-full flex items-center justify-center text-gray-500 text-sm">
                {graphRange === 'all' ? 'Not enough data for a graph yet' : 'Not enough data in this range'}
              </div>
            )}
          </div>
          {!eloLoading && chartData.datasets.length > 0 && chartData.datasets[0].data.length > 1 && (
            <div className="flex justify-center items-center gap-2 mt-2">
              <button
                onClick={() => chartRef.current?.resetZoom()}
                className="px-3 py-1 text-xs bg-background text-gray-400 rounded-lg hover:text-white transition-colors"
              >
                Reset Zoom
              </button>
              {chartData.trendSlopePerDay !== null && chartData.trendSlopePerDay !== undefined && (
                <button
                  onClick={() => setShowSlope(v => !v)}
                  className={`px-3 py-1 text-xs rounded-lg transition-colors ${
                    showSlope ? 'bg-accent text-white' : 'bg-background text-gray-400 hover:text-white'
                  }`}
                >
                  Slope
                </button>
              )}
              <NvdaToggle on={showNvda} onToggle={() => setShowNvda(v => !v)} data={nvda.data} error={nvda.error} />
            </div>
          )}
          {showNvda && chartData.nvdaCorrelation != null && (
            <div className="mt-2 text-center text-xs">
              <span className="text-gray-400">ELO vs NVDA: </span>
              <span className="font-semibold text-white">{chartData.nvdaCorrelation.toFixed(2)}</span>
              <span className="text-gray-500"> · {describeCorrelation(chartData.nvdaCorrelation)}</span>
            </div>
          )}
          {showSlope && chartData.trendSlopePerDay !== null && chartData.trendSlopePerDay !== undefined && (
            <div className="mt-2 text-center text-xs">
              <span className="text-gray-400">Trend slope: </span>
              <span className={`font-semibold ${
                chartData.trendSlopePerDay > 0 ? 'text-success' : chartData.trendSlopePerDay < 0 ? 'text-error' : 'text-gray-300'
              }`}>
                {chartData.trendSlopePerDay > 0 ? '+' : ''}{chartData.trendSlopePerDay.toFixed(1)} ELO/day
              </span>
            </div>
          )}
        </div>
      </section>

      <CertaintyChart
        player={player}
        players={players}
        allMatches={allMatches}
        currentSeasonNumber={currentSeason?.seasonNumber}
      />

      <LuckyPointsChart
        player={player}
        players={players}
        matches={matches}
        allMatches={allMatches}
        seasons={allSeasons}
        seasonNumber={season === 'all' ? currentSeason?.seasonNumber : season}
      />

      {/* Opponent Breakdown */}
      {stats.opponentStats.length > 0 && (
        <section className="mb-4">
          <h2 className="text-lg font-semibold text-white mb-3">Head to Head</h2>
          <div className="space-y-2">
            {stats.opponentStats.map((opp) => {
              const total = opp.wins + opp.losses
              const winPct = total > 0 ? (opp.wins / total) * 100 : 0

              return (
                <button
                  key={opp.opponentId}
                  onClick={() => { setH2hOpponent({ id: opp.opponentId, name: opp.opponentName }); setH2hRange('all') }}
                  className="w-full text-left bg-background-light rounded-xl p-3 border border-background-lighter hover:border-accent/40 transition-colors active:scale-[0.99]"
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span className="font-medium text-white text-sm truncate min-w-0">{opp.opponentName}</span>
                      <svg className="w-3.5 h-3.5 text-gray-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    </span>
                    <span className="text-xs text-gray-400 flex-shrink-0 ml-2">
                      {total} game{total !== 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="relative h-1.5 bg-error/30 rounded-full overflow-hidden">
                    <div
                      className="absolute left-0 top-0 h-full bg-success rounded-full transition-all duration-500"
                      style={{ width: `${winPct}%` }}
                    />
                  </div>
                  <div className="flex justify-between mt-1.5 text-xs">
                    <span className="text-success">{opp.wins}W</span>
                    <span className="text-error">{opp.losses}L</span>
                  </div>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {/* Match History */}
      <section>
        <h2 className="text-lg font-semibold text-white mb-3">
          Match History
          <span className="text-sm font-normal text-gray-400 ml-2">({playerMatches.length})</span>
        </h2>
        <div className="space-y-2">
          {playerMatches.length > 0 ? (
            playerMatches.map((match) => (
              <div
                key={match.id}
                className={`p-3 rounded-xl border ${
                  match.isWin
                    ? 'bg-success/5 border-success/20'
                    : 'bg-error/5 border-error/20'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className={`text-sm font-bold w-5 ${match.isWin ? 'text-success' : 'text-error'}`}>
                      {match.isWin ? 'W' : 'L'}
                    </span>
                    <div>
                      <div className="text-white text-sm font-medium">
                        vs {match.opponent?.displayName || 'Unknown'}
                      </div>
                      <div className="text-xs text-gray-500">
                        {match.createdAt.toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })}
                        {' · '}
                        First to {match.matchType}
                      </div>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <div className="text-white font-bold text-sm">
                      {match.playerScore}–{match.opponentScore}
                    </div>
                    <div className={`text-xs ${match.isWin ? 'text-success' : 'text-error'}`}>
                      {formatEloDelta(match.eloDelta)} ELO
                    </div>
                    {(match.playerLucky > 0 || match.opponentLucky > 0) && (
                      <div className="text-[11px] text-yellow-400/90 whitespace-nowrap" title="Lucky points (this player – opponent)">
                        🍀 {match.playerLucky}–{match.opponentLucky}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))
          ) : (
            <div className="text-center py-8 text-gray-400 text-sm">
              No matches played yet
            </div>
          )}
        </div>
      </section>

      {/* Manage player */}
      <section className="mt-8 mb-4 space-y-2">
        {player.retiredFromSeason == null && (
          <button
            type="button"
            disabled={reactivating}
            onClick={async () => {
              if (!window.confirm(`Retire ${player.displayName}? They'll be hidden from this season on, but all history stays.`)) return
              setReactivating(true)
              try { await retirePlayer(player.id, true) } finally { setReactivating(false) }
            }}
            className="w-full py-2.5 rounded-xl border border-background-lighter text-gray-400 text-sm font-medium hover:bg-background-lighter hover:text-gray-200 transition-colors disabled:opacity-50"
          >
            👋 Retire player (keep history)
          </button>
        )}
        <button
          type="button"
          onClick={() => { setDeletePassword(''); setDeleteError(''); setShowDeleteModal(true) }}
          className="w-full py-2.5 rounded-xl border border-error/30 text-error/80 text-sm font-medium hover:bg-error/10 hover:text-error transition-colors"
        >
          Delete player
        </button>
      </section>

      <Modal isOpen={showDeleteModal} onClose={() => setShowDeleteModal(false)} title="Delete Player">
        <div className="space-y-4">
          <div className="bg-error/10 border border-error/30 rounded-xl p-4">
            <p className="text-error font-medium mb-1">⚠️ Warning</p>
            <p className="text-gray-300 text-sm">
              This permanently deletes <strong className="text-white">{player.displayName}</strong> and all their
              matches. It can't be undone — if they just left, retire them instead.
            </p>
          </div>
          <Input
            label="Password"
            type="password"
            value={deletePassword}
            onChange={(e) => { setDeletePassword(e.target.value); setDeleteError('') }}
            placeholder="Required to delete"
            error={deleteError || undefined}
          />
          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => setShowDeleteModal(false)} className="flex-1">
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={deleting}
              disabled={!deletePassword}
              className="flex-1 !bg-error hover:!bg-error/80"
              onClick={async () => {
                setDeleting(true)
                try {
                  await deletePlayer(player.id, deletePassword)
                  navigate('/leaderboard')
                } catch (err) {
                  setDeleteError(err instanceof Error ? err.message : 'Failed to delete player')
                } finally {
                  setDeleting(false)
                }
              }}
            >
              Delete Player
            </Button>
          </div>
        </div>
      </Modal>

      {/* Compare ELO Graph Modal */}
      <EloGraphModal
        isOpen={showCompareModal}
        onClose={() => setShowCompareModal(false)}
        players={players}
        initialPlayerIds={id ? [id] : []}
      />

      {/* Head-to-head history modal */}
      <Modal
        isOpen={h2hOpponent !== null}
        onClose={() => setH2hOpponent(null)}
        title={h2hOpponent ? `${player?.displayName || 'Player'} vs ${h2hOpponent.name}` : ''}
        maxWidth="lg"
      >
        <div className="space-y-4">
          {/* Date range selector */}
          <div className="flex gap-1 p-1 bg-background rounded-lg">
            {([
              { id: 'all', label: 'All' },
              { id: '30d', label: '1M' },
              { id: '7d', label: '1W' },
              { id: '1d', label: '1D' },
              { id: 'custom', label: 'Custom' },
            ] as const).map(opt => (
              <button
                key={opt.id}
                onClick={() => setH2hRange(opt.id)}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  h2hRange === opt.id ? 'bg-accent text-white' : 'text-gray-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {h2hRange === 'custom' && (
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <label className="block text-[10px] uppercase tracking-wide text-gray-500 mb-1">From</label>
                <input
                  type="date"
                  value={toInputDate(h2hFrom)}
                  max={toInputDate(h2hTo)}
                  onChange={(e) => e.target.value && setH2hFrom(fromInputDate(e.target.value))}
                  className="w-full px-2 py-1.5 rounded-lg bg-background border border-background-lighter text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent/50"
                />
              </div>
              <div className="flex-1">
                <label className="block text-[10px] uppercase tracking-wide text-gray-500 mb-1">To</label>
                <input
                  type="date"
                  value={toInputDate(h2hTo)}
                  min={toInputDate(h2hFrom)}
                  onChange={(e) => e.target.value && setH2hTo(fromInputDate(e.target.value))}
                  className="w-full px-2 py-1.5 rounded-lg bg-background border border-background-lighter text-white text-sm focus:outline-none focus:ring-2 focus:ring-accent/50"
                />
              </div>
            </div>
          )}

          {/* Record summary */}
          <div className="flex items-center justify-between bg-background rounded-xl p-3">
            <div className="text-sm text-gray-400">
              {h2hRecord.total} game{h2hRecord.total !== 1 ? 's' : ''}
            </div>
            <div className="flex items-center gap-3 text-sm font-semibold">
              <span className="text-success">{h2hRecord.wins}W</span>
              <span className="text-error">{h2hRecord.losses}L</span>
              <span className="text-gray-300">
                {h2hRecord.total > 0 ? Math.round((h2hRecord.wins / h2hRecord.total) * 100) : 0}%
              </span>
            </div>
          </div>

          {/* All-time head-to-head analytics */}
          {h2hStats && h2hStats.total > 0 && (
            <div className="bg-background rounded-xl p-3">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-gray-400">All-time head-to-head</span>
                <span className="text-[11px] text-gray-500">{h2hStats.total} games</span>
              </div>

              {/* Names + overall wins */}
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                <span className="text-left text-sm font-semibold text-white truncate">{h2hStats.a.name}</span>
                <span className="text-[10px] uppercase tracking-wide text-gray-500 text-center">wins</span>
                <span className="text-right text-sm font-semibold text-white truncate">{h2hStats.b.name}</span>
              </div>
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 mb-1">
                <span className={`text-left text-2xl font-display font-bold ${h2hStats.a.wins >= h2hStats.b.wins ? 'text-success' : 'text-gray-400'}`}>{h2hStats.a.wins}</span>
                <span className="text-gray-600 text-center">–</span>
                <span className={`text-right text-2xl font-display font-bold ${h2hStats.b.wins >= h2hStats.a.wins ? 'text-success' : 'text-gray-400'}`}>{h2hStats.b.wins}</span>
              </div>

              <H2HStatRow
                label="Longest win streak"
                left={h2hStats.a.longestWinStreak.length > 0
                  ? <span><span className="font-semibold text-white">{h2hStats.a.longestWinStreak.length}</span><span className="block text-[10px] text-gray-500">{formatStreakDates(h2hStats.a.longestWinStreak.startDate, h2hStats.a.longestWinStreak.endDate)}</span></span>
                  : '—'}
                right={h2hStats.b.longestWinStreak.length > 0
                  ? <span><span className="font-semibold text-white">{h2hStats.b.longestWinStreak.length}</span><span className="block text-[10px] text-gray-500">{formatStreakDates(h2hStats.b.longestWinStreak.startDate, h2hStats.b.longestWinStreak.endDate)}</span></span>
                  : '—'}
              />

              <H2HStatRow
                label="Biggest win"
                left={h2hStats.a.biggestWin
                  ? <span><span className="font-semibold text-white">{h2hStats.a.biggestWin.playerScore}–{h2hStats.a.biggestWin.opponentScore}</span><span className="block text-[10px] text-gray-500">{shortDate(h2hStats.a.biggestWin.date)}</span></span>
                  : '—'}
                right={h2hStats.b.biggestWin
                  ? <span><span className="font-semibold text-white">{h2hStats.b.biggestWin.playerScore}–{h2hStats.b.biggestWin.opponentScore}</span><span className="block text-[10px] text-gray-500">{shortDate(h2hStats.b.biggestWin.date)}</span></span>
                  : '—'}
              />

              <H2HStatRow
                label="ELO from matchup"
                left={<span className={`font-semibold ${h2hStats.a.netElo > 0 ? 'text-success' : h2hStats.a.netElo < 0 ? 'text-error' : 'text-gray-400'}`}>{formatEloDelta(h2hStats.a.netElo)}</span>}
                right={<span className={`font-semibold ${h2hStats.b.netElo > 0 ? 'text-success' : h2hStats.b.netElo < 0 ? 'text-error' : 'text-gray-400'}`}>{formatEloDelta(h2hStats.b.netElo)}</span>}
              />

              <H2HStatRow
                label="Total points scored"
                left={h2hStats.a.pointsScored}
                right={h2hStats.b.pointsScored}
              />

              <H2HStatRow
                label="Avg win margin"
                left={h2hStats.a.wins > 0 ? `${h2hStats.a.avgWinMargin} pts` : '—'}
                right={h2hStats.b.wins > 0 ? `${h2hStats.b.avgWinMargin} pts` : '—'}
              />

              <H2HStatRow
                label="11-0 wins"
                left={<span className="inline-flex items-center gap-1">{h2hStats.a.perfectWins > 0 && <span>🔫</span>}{h2hStats.a.perfectWins}</span>}
                right={<span className="inline-flex items-center gap-1">{h2hStats.b.perfectWins}{h2hStats.b.perfectWins > 0 && <span>🔫</span>}</span>}
              />

              <H2HStatRow
                label="Lucky pts (avg · total)"
                left={<span>🍀 {h2hStats.a.avgLucky} · {h2hStats.a.totalLucky}</span>}
                right={<span>{h2hStats.b.avgLucky} · {h2hStats.b.totalLucky} 🍀</span>}
              />

              {/* Close matches + overview */}
              <div className="mt-2 pt-2 border-t border-background-lighter/50 flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-400">
                <span>
                  <span className="text-gray-300 font-medium">{h2hStats.closeMatches}</span> close game{h2hStats.closeMatches !== 1 ? 's' : ''} (deuce)
                  {h2hStats.closeMatches > 0 && (
                    <span className="text-gray-500"> · {h2hStats.a.name} {h2hStats.closeWinsA} · {h2hStats.b.name} {h2hStats.closeWinsB}</span>
                  )}
                </span>
                <span className="text-gray-500">avg {h2hStats.avgTotalPoints} pts/game</span>
              </div>
            </div>
          )}

          {/* Game list */}
          <div className="space-y-2 max-h-[50vh] overflow-y-auto">
            {h2hMatches.length === 0 ? (
              <p className="text-sm text-gray-500 text-center py-8">No games in this range</p>
            ) : (
              h2hMatches.map(match => (
                <div
                  key={match.id}
                  className={`p-3 rounded-xl border ${
                    match.isWin ? 'bg-success/5 border-success/20' : 'bg-error/5 border-error/20'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <span className={`text-sm font-bold w-5 ${match.isWin ? 'text-success' : 'text-error'}`}>
                        {match.isWin ? 'W' : 'L'}
                      </span>
                      <div className="text-xs text-gray-400">
                        {match.createdAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                        {(match.playerLucky > 0) && (
                          <span className="ml-2 text-gray-500">🍀 {match.playerLucky}</span>
                        )}
                      </div>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <div className="text-white font-bold text-sm">
                        {match.playerScore}–{match.opponentScore}
                      </div>
                      <div className={`text-xs ${match.isWin ? 'text-success' : 'text-error'}`}>
                        {formatEloDelta(match.eloDelta)} ELO
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      {/* Games behind a streak / period record */}
      <Modal
        isOpen={gamesModal !== null}
        onClose={() => setGamesModal(null)}
        title={gamesModal?.title || ''}
        maxWidth="lg"
      >
        {(() => {
          const totalElo = modalGames.reduce((s, m) => s + m.eloDelta, 0)
          const wins = modalGames.filter(m => m.isWin).length
          return (
            <div className="space-y-4">
              {/* Summary */}
              <div className="flex items-center justify-between gap-3 bg-background rounded-xl p-3">
                <div className="min-w-0">
                  <div className={`text-2xl font-display font-bold ${gamesModal?.tone === 'error' ? 'text-error' : 'text-success'}`}>
                    {modalGames.length}
                    <span className="text-sm font-medium text-gray-400 ml-1">games</span>
                  </div>
                  <div className="text-[11px] text-gray-500 mt-0.5">{gamesModal?.subtitle}</div>
                </div>
                <div className="text-right flex-shrink-0">
                  <div className={`text-lg font-bold ${totalElo > 0 ? 'text-success' : totalElo < 0 ? 'text-error' : 'text-gray-400'}`}>
                    {formatEloDelta(totalElo)}
                  </div>
                  <div className="text-[11px] text-gray-500">
                    {wins}W {modalGames.length - wins}L
                  </div>
                </div>
              </div>

              {/* Games */}
              <div className="space-y-2 max-h-[55vh] overflow-y-auto">
                {modalGames.map((match, i) => (
                  <div
                    key={match.id}
                    className={`p-3 rounded-xl border ${
                      match.isWin ? 'bg-success/5 border-success/20' : 'bg-error/5 border-error/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-xs font-bold text-gray-500 w-5 flex-shrink-0">#{i + 1}</span>
                        <div className="min-w-0">
                          <div className="text-white text-sm font-medium truncate">
                            vs {match.opponent?.displayName || 'Unknown'}
                          </div>
                          <div className="text-xs text-gray-500">
                            {match.createdAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                            {match.playerLucky > 0 && <span className="ml-2">🍀 {match.playerLucky}</span>}
                          </div>
                        </div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <div className="text-white font-bold text-sm">
                          {match.playerScore}–{match.opponentScore}
                        </div>
                        <div className={`text-xs ${match.isWin ? 'text-success' : 'text-error'}`}>
                          {formatEloDelta(match.eloDelta)} ELO
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )
        })()}
      </Modal>
    </div>
  )
}
