/**
 * New Match page
 * Form to log one or more ping pong games between the same two players
 */

import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { usePlayers } from '../hooks/usePlayers'
import { useMatches } from '../hooks/useMatches'
import { useSeason } from '../hooks/useSeason'
import { classifyActivity } from '../hooks/useStats'
import { validateMatch, applyScoreInput, type ScoreSide } from '../lib/validation'
import { expectedScore } from '../lib/elo'
import { luckyRate, simulateGame, type PredictedGame } from '../lib/prediction'
import { celebrateMatches } from '../lib/api'
import { WhatIf } from '../components/match/WhatIf'
import { ToastContainer, useToast, Button } from '../components/ui'
import type { Match, NewMatchInput, User } from '../types'

interface GameEntry {
  playerAScore: string
  playerBScore: string
  playerALucky: string
  playerBLucky: string
  autoSide?: ScoreSide | null
}

export default function NewMatch() {
  const navigate = useNavigate()
  const { players, loading: playersLoading, refresh: refreshPlayers } = usePlayers()
  const { matches, createMatch } = useMatches()
  const { currentSeason } = useSeason()
  const { toasts, showToast, removeToast } = useToast()
  const [submitting, setSubmitting] = useState(false)
  const [submitProgress, setSubmitProgress] = useState('')

  const [playerA, setPlayerA] = useState<User | null>(null)
  const [playerB, setPlayerB] = useState<User | null>(null)
  const [games, setGames] = useState<GameEntry[]>([{ playerAScore: '', playerBScore: '', playerALucky: '', playerBLucky: '' }])
  const matchType = 11 as const // All games first to 11
  const [gameErrors, setGameErrors] = useState<(string | null)[]>([])
  const scoreInputRefs = useRef<Map<string, HTMLInputElement>>(new Map())
  const searchInputRef = useRef<HTMLInputElement>(null)
  const [focusTarget, setFocusTarget] = useState<string | null>(null)

  // Focus a score input when target changes
  useEffect(() => {
    if (focusTarget) {
      // Small delay to let the DOM render the new row
      const timer = setTimeout(() => {
        scoreInputRefs.current.get(focusTarget)?.focus()
        setFocusTarget(null)
      }, 50)
      return () => clearTimeout(timer)
    }
  }, [focusTarget])

  const setScoreRef = useCallback((key: string, el: HTMLInputElement | null) => {
    if (el) scoreInputRefs.current.set(key, el)
    else scoreInputRefs.current.delete(key)
  }, [])

  // Blended win probability: H2H history + ELO, with more weight on history
  const winProb = useMemo(() => {
    if (!playerA || !playerB) return null

    // ELO-based probability
    const eloProbA = expectedScore(playerA.eloRating, playerB.eloRating)

    // Head-to-head record
    const h2hMatches = matches.filter(m =>
      (m.playerAId === playerA.id && m.playerBId === playerB.id) ||
      (m.playerAId === playerB.id && m.playerBId === playerA.id)
    )
    const h2hGames = h2hMatches.length
    const h2hWinsA = h2hMatches.filter(m => m.winnerId === playerA.id).length
    const h2hProbA = h2hGames > 0 ? h2hWinsA / h2hGames : 0.5

    // Blend: each H2H game shifts 7% weight toward history, max 70%
    const h2hWeight = Math.min(h2hGames * 0.07, 0.7)
    const eloWeight = 1 - h2hWeight
    const blendedA = eloWeight * eloProbA + h2hWeight * h2hProbA
    const pctA = Math.round(blendedA * 100)

    return {
      pctA: Math.max(1, Math.min(99, pctA)),
      pctB: Math.max(1, Math.min(99, 100 - pctA)),
      h2hGames,
      h2hWinsA,
      h2hWinsB: h2hGames - h2hWinsA,
    }
  }, [playerA, playerB, matches])

  const updateGame = (index: number, field: Exclude<keyof GameEntry, 'autoSide'>, value: string) => {
    setGames(prev => prev.map((g, i) => {
      if (i !== index) return g
      if (field !== 'playerAScore' && field !== 'playerBScore') return { ...g, [field]: value }
      const { scores, autoSide } = applyScoreInput(
        field === 'playerAScore' ? 'A' : 'B',
        value,
        { A: g.playerAScore, B: g.playerBScore },
        g.autoSide ?? null,
      )
      return { ...g, playerAScore: scores.A, playerBScore: scores.B, autoSide }
    }))
    setGameErrors(prev => prev.map((e, i) => i === index ? null : e))
  }

  const addGame = () => {
    const newIndex = games.length
    setGames(prev => [...prev, { playerAScore: '', playerBScore: '', playerALucky: '', playerBLucky: '' }])
    setGameErrors(prev => [...prev, null])
    setFocusTarget(`${newIndex}-A`)
  }

  const removeGame = (index: number) => {
    if (games.length <= 1) return
    setGames(prev => prev.filter((_, i) => i !== index))
    setGameErrors(prev => prev.filter((_, i) => i !== index))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!playerA || !playerB) {
      showToast('Please select both players', 'error')
      return
    }

    // Validate all games
    const inputs: NewMatchInput[] = []
    const errors: (string | null)[] = []
    let hasError = false

    for (const game of games) {
      const pAScore = parseInt(game.playerAScore) || 0
      const pBScore = parseInt(game.playerBScore) || 0
      const pALucky = parseInt(game.playerALucky) || 0
      const pBLucky = parseInt(game.playerBLucky) || 0

      const input: NewMatchInput = {
        playerAId: playerA.id,
        playerBId: playerB.id,
        playerAScore: pAScore,
        playerBScore: pBScore,
        matchType,
        playerALuckyPoints: pALucky,
        playerBLuckyPoints: pBLucky,
      }
      const validation = validateMatch(input)
      if (!validation.isValid) {
        errors.push(validation.error || 'Invalid score')
        hasError = true
      } else if (pALucky > pAScore) {
        errors.push(`Lucky points can't exceed score (${pAScore})`)
        hasError = true
      } else if (pBLucky > pBScore) {
        errors.push(`Lucky points can't exceed score (${pBScore})`)
        hasError = true
      } else {
        errors.push(null)
      }
      inputs.push(input)
    }

    if (hasError) {
      setGameErrors(errors)
      showToast('Some games have invalid scores — check below', 'error')
      return
    }

    // Submit all games sequentially
    setSubmitting(true)
    let savedCount = 0
    const saved: Match[] = []
    try {
      for (let i = 0; i < inputs.length; i++) {
        setSubmitProgress(`Saving game ${i + 1} of ${inputs.length}...`)
        saved.push(await createMatch(inputs[i], { celebrate: false }))
        savedCount++
      }
      celebrateMatches(saved)
      await refreshPlayers()
      const gameWord = inputs.length === 1 ? 'game' : 'games'
      showToast(`${savedCount} ${gameWord} saved successfully!`, 'success')

      setTimeout(() => {
        navigate('/leaderboard')
      }, 1000)
    } catch (err) {
      celebrateMatches(saved)
      showToast(
        `Saved ${savedCount} of ${inputs.length} games. ${err instanceof Error ? err.message : 'Failed to save remaining games.'}`,
        'error'
      )
    } finally {
      setSubmitting(false)
      setSubmitProgress('')
    }
  }

  // Sort players alphabetically
  const sortedPlayers = useMemo(
    () => players
      .filter(p => p.retiredFromSeason == null)
      .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [players]
  )
  const [playerSearch, setPlayerSearch] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const activity = useMemo(
    () => classifyActivity(players, matches, currentSeason?.seasonNumber),
    [players, matches, currentSeason],
  )
  const inactivePlayerCount = useMemo(
    () => sortedPlayers.filter(p => activity.get(p.id) !== 'active').length,
    [sortedPlayers, activity],
  )
  // Search always covers everyone; otherwise inactive players stay hidden unless shown or picked
  const filteredPlayers = useMemo(() => {
    const q = playerSearch.trim().toLowerCase()
    if (q) return sortedPlayers.filter(p => p.displayName.toLowerCase().includes(q))
    if (showInactive) return sortedPlayers
    return sortedPlayers.filter(
      p => activity.get(p.id) === 'active' || p.id === playerA?.id || p.id === playerB?.id
    )
  }, [sortedPlayers, playerSearch, showInactive, activity, playerA, playerB])

  const [prediction, setPrediction] = useState<PredictedGame | null>(null)
  const luckyRates = useMemo(
    () => (playerA && playerB ? { a: luckyRate(matches, playerA.id), b: luckyRate(matches, playerB.id) } : null),
    [matches, playerA, playerB],
  )
  const predict = useCallback(() => {
    if (!winProb || !luckyRates) return
    setPrediction(simulateGame(winProb.pctA / 100, luckyRates.a, luckyRates.b))
  }, [winProb, luckyRates])

  // Keep an open prediction in sync with the chosen matchup
  useEffect(() => {
    setPrediction(prev => (prev && winProb && luckyRates ? simulateGame(winProb.pctA / 100, luckyRates.a, luckyRates.b) : null))
  }, [winProb, luckyRates])

  const selectPlayer = (player: User, slot: 'A' | 'B') => {
    if (slot === 'A') {
      if (playerB?.id === player.id) setPlayerB(null)
      setPlayerA(player)
      if (playerB && playerB.id !== player.id) {
        setFocusTarget('0-A')
      } else {
        // Player A picked, need player B — focus search bar and select text
        setTimeout(() => {
          if (searchInputRef.current) {
            searchInputRef.current.focus()
            searchInputRef.current.select()
          }
        }, 50)
      }
    } else {
      if (playerA?.id === player.id) setPlayerA(null)
      setPlayerB(player)
      if (playerA && playerA.id !== player.id) {
        // Both players selected — focus first score input
        setFocusTarget('0-A')
      }
    }
  }

  if (playersLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary border-t-accent"></div>
      </div>
    )
  }

  // Need at least 2 players to create a match
  if (players.length < 2) {
    return (
      <div className="p-4 max-w-lg mx-auto">
        <header className="mb-6 safe-top pt-2">
          <h1 className="text-2xl font-display font-bold text-white">
            New Match
          </h1>
        </header>
        
        <div className="text-center py-12">
          <div className="text-6xl mb-4">👥</div>
          <h2 className="text-xl font-semibold text-white mb-2">
            Need More Players
          </h2>
          <p className="text-gray-400 mb-4">
            At least 2 players needed to log matches.
          </p>
          <Button onClick={() => navigate('/leaderboard')} variant="primary">
            Add Players
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="p-4 max-w-lg mx-auto">
      {/* Header */}
      <header className="mb-6 safe-top pt-2">
        <h1 className="text-2xl font-display font-bold text-white">
          New Match
        </h1>
        <p className="text-gray-400 text-sm">
          Log your latest ping pong battle
        </p>
      </header>

      {/* Match Form */}
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Match Type */}
        {/* Players Selection */}
        <div className="bg-background-light rounded-2xl p-4 border border-background-lighter">
          <label className="block text-sm font-medium text-gray-300 mb-3">
            {playerA && playerB ? 'Matchup' : 'Select Players'}
          </label>

          {players.length > 4 && (
            <input
              ref={searchInputRef}
              type="search"
              value={playerSearch}
              onChange={(e) => setPlayerSearch(e.target.value)}
              placeholder="Search players..."
              className="w-full mb-3 px-3 py-2 rounded-xl bg-background border border-background-lighter text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent"
              aria-label="Search players"
            />
          )}

          {/* Player list */}
          <div className="grid grid-cols-2 gap-2">
            {filteredPlayers.map((player) => {
              const isSelectedA = playerA?.id === player.id
              const isSelectedB = playerB?.id === player.id
              const isSelected = isSelectedA || isSelectedB
              const bothSelected = playerA && playerB
              
              return (
                <button
                  key={player.id}
                  type="button"
                  onClick={() => {
                    if (isSelectedA) {
                      setPlayerA(null)
                    } else if (isSelectedB) {
                      setPlayerB(null)
                    } else if (!playerA) {
                      selectPlayer(player, 'A')
                    } else if (!playerB) {
                      selectPlayer(player, 'B')
                    }
                  }}
                  className={`relative flex items-center gap-2 p-3 rounded-xl text-sm font-medium transition-all ${
                    isSelected
                      ? 'bg-accent text-white ring-2 ring-accent ring-offset-1 ring-offset-background-light'
                      : bothSelected
                        ? 'bg-background text-gray-500'
                        : 'bg-background text-gray-300 hover:bg-background-lighter'
                  }`}
                >
                  {/* Selection badge */}
                  {isSelected && (
                    <span className="w-5 h-5 rounded-full bg-white/20 flex items-center justify-center text-xs font-bold flex-shrink-0">
                      {isSelectedA ? '1' : '2'}
                    </span>
                  )}
                  <span className="truncate">{player.displayName}</span>
                </button>
              )
            })}
          </div>
          {playerSearch.trim() && filteredPlayers.length === 0 && (
            <p className="mt-2 text-xs text-gray-500 text-center">No players match your search</p>
          )}
          {!playerSearch.trim() && inactivePlayerCount > 0 && (
            <button
              type="button"
              onClick={() => setShowInactive(v => !v)}
              className="w-full mt-2 py-2 rounded-xl border border-dashed border-background-lighter text-gray-400 text-xs font-medium hover:text-white hover:border-gray-500 transition-colors"
            >
              {showInactive ? 'Hide inactive players' : `+ Add inactive player (${inactivePlayerCount})`}
            </button>
          )}

          {/* VS display with names, H2H record, and blended win probability */}
          {playerA && playerB && winProb && (
            <div className="mt-3 p-3 bg-background rounded-xl">
              <div className="flex items-center gap-3">
                <div className="flex-1 text-center">
                  <div className="text-white font-bold">{playerA.displayName}</div>
                  <div className="text-xs text-gray-400">{playerA.eloRating} ELO</div>
                </div>
                <div className="text-accent font-display font-bold text-sm">VS</div>
                <div className="flex-1 text-center">
                  <div className="text-white font-bold">{playerB.displayName}</div>
                  <div className="text-xs text-gray-400">{playerB.eloRating} ELO</div>
                </div>
              </div>
              {/* H2H record */}
              {winProb.h2hGames > 0 && (
                <div className="mt-2 flex justify-center">
                  <span className="text-xs text-gray-500">
                    H2H: <span className="text-gray-300">{winProb.h2hWinsA}</span>–<span className="text-gray-300">{winProb.h2hWinsB}</span>
                    <span className="text-gray-600 ml-1">({winProb.h2hGames} games)</span>
                  </span>
                </div>
              )}
              {/* Win probability bar */}
              <div className="mt-2.5 pt-2.5 border-t border-background-lighter">
                <div className="flex justify-between text-xs mb-1.5">
                  <span className={winProb.pctA >= winProb.pctB ? 'text-accent font-semibold' : 'text-gray-400'}>{winProb.pctA}%</span>
                  <span className="text-gray-500">Win Probability</span>
                  <span className={winProb.pctB >= winProb.pctA ? 'text-accent font-semibold' : 'text-gray-400'}>{winProb.pctB}%</span>
                </div>
                <div className="flex h-1.5 rounded-full overflow-hidden gap-0.5">
                  <div
                    className="rounded-full transition-all duration-500"
                    style={{
                      width: `${winProb.pctA}%`,
                      backgroundColor: winProb.pctA >= winProb.pctB ? '#f97316' : '#4b5563',
                    }}
                  />
                  <div
                    className="rounded-full transition-all duration-500"
                    style={{
                      width: `${winProb.pctB}%`,
                      backgroundColor: winProb.pctB > winProb.pctA ? '#f97316' : '#4b5563',
                    }}
                  />
                </div>
              </div>

              {/* Score prediction (for fun, never saved) */}
              <div className="mt-2.5 pt-2.5 border-t border-background-lighter">
                {prediction ? (
                  <div className="text-center">
                    <div className="text-[10px] uppercase tracking-wider text-gray-500 mb-1">🔮 Predicted score</div>
                    <div className="flex items-center justify-center gap-3">
                      <span className={`font-display font-bold text-2xl ${prediction.scoreA > prediction.scoreB ? 'text-accent' : 'text-gray-300'}`}>
                        {prediction.scoreA}
                      </span>
                      <span className="text-gray-500">–</span>
                      <span className={`font-display font-bold text-2xl ${prediction.scoreB > prediction.scoreA ? 'text-accent' : 'text-gray-300'}`}>
                        {prediction.scoreB}
                      </span>
                    </div>
                    <div className="text-xs text-yellow-400/90 mt-0.5">
                      &#9733; {prediction.luckyA} – {prediction.luckyB} lucky
                    </div>
                    <div className="flex items-center justify-center gap-3 mt-2">
                      <button type="button" onClick={predict} className="text-xs font-medium text-accent hover:underline">
                        🎲 Predict again
                      </button>
                      <button type="button" onClick={() => setPrediction(null)} className="text-xs text-gray-500 hover:text-gray-300">
                        Hide
                      </button>
                    </div>
                    <div className="text-[10px] text-gray-600 mt-1">Just for fun — not saved</div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={predict}
                    className="w-full py-2 rounded-lg bg-accent/10 text-accent text-xs font-semibold hover:bg-accent/20 transition-colors"
                  >
                    🔮 Predict score
                  </button>
                )}
                <WhatIf playerA={playerA} playerB={playerB} focus={prediction} />
              </div>
            </div>
          )}
        </div>

        {/* Games / Scores */}
        {playerA && playerB && (
          <div className="bg-background-light rounded-2xl p-4 border border-background-lighter">
            <div className="flex items-center justify-between mb-3">
              <label className="block text-sm font-medium text-gray-300">
                Scores
              </label>
              <span className="text-xs text-gray-500">
                {games.length} {games.length === 1 ? 'game' : 'games'}
              </span>
            </div>

            {/* Column headers */}
            <div className="grid gap-2 mb-2" style={{ gridTemplateColumns: '1fr auto 1fr auto' }}>
              <div className="text-center text-xs text-gray-400 truncate px-1">
                {playerA.displayName}
              </div>
              <div></div>
              <div className="text-center text-xs text-gray-400 truncate px-1">
                {playerB.displayName}
              </div>
              <div className="w-8"></div>
            </div>

            {/* Game rows */}
            <div className="space-y-2">
              {games.map((game, index) => (
                <div key={index}>
                  <div className="grid gap-2 items-center" style={{ gridTemplateColumns: '1fr auto 1fr auto' }}>
                    <input
                      ref={(el) => setScoreRef(`${index}-A`, el)}
                      type="number"
                      min="0"
                      max="99"
                      value={game.playerAScore}
                      onChange={(e) => updateGame(index, 'playerAScore', e.target.value)}
                      className={`w-full bg-background border rounded-xl px-3 py-3 text-white text-center text-2xl font-bold focus:outline-none focus:ring-2 focus:ring-accent ${
                        gameErrors[index] ? 'border-error' : 'border-background-lighter'
                      }`}
                      placeholder="0"
                    />
                    <span className="text-gray-500 text-sm font-medium">–</span>
                    <input
                      ref={(el) => setScoreRef(`${index}-B`, el)}
                      type="number"
                      min="0"
                      max="99"
                      value={game.playerBScore}
                      onChange={(e) => updateGame(index, 'playerBScore', e.target.value)}
                      className={`w-full bg-background border rounded-xl px-3 py-3 text-white text-center text-2xl font-bold focus:outline-none focus:ring-2 focus:ring-accent ${
                        gameErrors[index] ? 'border-error' : 'border-background-lighter'
                      }`}
                      placeholder="0"
                    />
                    <button
                      type="button"
                      onClick={() => removeGame(index)}
                      disabled={games.length <= 1}
                      className={`w-8 h-8 flex items-center justify-center rounded-lg transition-all ${
                        games.length <= 1
                          ? 'text-gray-700 cursor-not-allowed'
                          : 'text-gray-500 hover:text-error hover:bg-error/10'
                      }`}
                      title="Remove game"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                      </svg>
                    </button>
                  </div>
                  {/* Lucky points row */}
                  <div className="grid gap-2 items-center mt-1" style={{ gridTemplateColumns: '1fr auto 1fr auto' }}>
                    <input
                      type="number"
                      min="0"
                      max="30"
                      value={game.playerALucky}
                      onChange={(e) => updateGame(index, 'playerALucky', e.target.value)}
                      className="w-full bg-background border border-background-lighter rounded-lg px-2 py-1.5 text-yellow-400 text-center text-sm font-medium focus:outline-none focus:ring-1 focus:ring-yellow-500/50"
                      placeholder="0"
                      title="Lucky points"
                    />
                    <span className="text-yellow-500 text-xs">&#9733;</span>
                    <input
                      type="number"
                      min="0"
                      max="30"
                      value={game.playerBLucky}
                      onChange={(e) => updateGame(index, 'playerBLucky', e.target.value)}
                      className="w-full bg-background border border-background-lighter rounded-lg px-2 py-1.5 text-yellow-400 text-center text-sm font-medium focus:outline-none focus:ring-1 focus:ring-yellow-500/50"
                      placeholder="0"
                      title="Lucky points"
                    />
                    <div className="w-8"></div>
                  </div>
                  {gameErrors[index] && (
                    <p className="text-error text-xs mt-1 text-center">
                      {gameErrors[index]}
                    </p>
                  )}
                </div>
              ))}
            </div>

            {/* Add game button */}
            <button
              type="button"
              onClick={addGame}
              className="w-full mt-3 py-2.5 rounded-xl border-2 border-dashed border-background-lighter text-gray-400 text-sm font-medium hover:border-accent hover:text-accent transition-all"
            >
              + Add Game
            </button>
          </div>
        )}

        {/* Submit progress */}
        {submitting && submitProgress && (
          <div className="text-center text-sm text-accent animate-pulse">
            {submitProgress}
          </div>
        )}

        {/* Buttons */}
        <div className="flex gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={() => navigate('/leaderboard')}
            className="flex-1"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={!playerA || !playerB || games.every(g => !g.playerAScore && !g.playerBScore)}
            className="flex-1"
          >
            {games.length > 1 ? `Save ${games.length} Games` : 'Save Game'}
          </Button>
        </div>
      </form>

      {/* Toast notifications */}
      <ToastContainer toasts={toasts} removeToast={removeToast} />
    </div>
  )
}
