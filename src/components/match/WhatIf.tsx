import { useEffect, useMemo, useState } from 'react'
import { fetchWhatIf, type WhatIfOutcome } from '../../lib/api'
import type { User } from '../../types'

const STEPS = 20 // A wins 11-0 … 11-9, then B wins 11-9 … 11-0

const CSS = `
@keyframes whatif-pop { 0% { transform: scale(0.6); opacity: 0.2 } 60% { transform: scale(1.15); opacity: 1 } 100% { transform: scale(1) } }
`

interface Outcome {
  aScore: number
  bScore: number
  aWins: boolean
  loserScore: number
  aDelta: number
  bDelta: number
}

function outcomeAt(step: number, data: { aWins: WhatIfOutcome[]; bWins: WhatIfOutcome[] }): Outcome {
  const aWins = step < STEPS / 2
  const loserScore = aWins ? step : STEPS - 1 - step
  const o = (aWins ? data.aWins : data.bWins)[loserScore]
  return {
    aScore: aWins ? 11 : loserScore,
    bScore: aWins ? loserScore : 11,
    aWins,
    loserScore,
    aDelta: aWins ? o.winnerDelta : o.loserDelta,
    bDelta: aWins ? o.loserDelta : o.winnerDelta,
  }
}

/** Slider step for a score; deuce games count like 11-9 */
export function stepFor(scoreA: number, scoreB: number): number {
  const loser = Math.min(9, Math.min(scoreA, scoreB))
  return scoreA > scoreB ? loser : STEPS - 1 - loser
}

function vibe(o: Outcome, upset: boolean): string {
  if (o.loserScore === 0) return '🥯 Bagel!'
  if (upset) return '😱 Upset!'
  if (o.loserScore <= 3) return '💥 Demolition'
  if (o.loserScore <= 6) return '💪 Comfortable'
  if (o.loserScore <= 8) return '😅 Close one'
  return '🫣 Nail-biter'
}

const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`

function Side({ name, delta, winner, align }: { name: string; delta: number; winner: boolean; align: 'left' | 'right' }) {
  return (
    <div className={`min-w-0 flex-1 ${align === 'left' ? 'text-left' : 'text-right'}`}>
      <div className={`text-sm font-semibold truncate ${winner ? 'text-white' : 'text-gray-400'}`}><bdi>{name}</bdi></div>
      <div
        key={delta}
        className={`font-display font-black text-3xl leading-tight ${delta >= 0 ? 'text-success' : 'text-error'}`}
        style={{ animation: 'whatif-pop 0.35s ease-out both', textShadow: `0 0 16px ${delta >= 0 ? 'rgba(34,197,94,0.45)' : 'rgba(239,68,68,0.45)'}` }}
      >
        {signed(delta)}
      </div>
    </div>
  )
}

/** "What if the game ends X–Y?" — the exact points each player would get right now, for any score */
export function WhatIf({ playerA, playerB, focus }: { playerA: User; playerB: User; focus?: { scoreA: number; scoreB: number } | null }) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<{ aWins: WhatIfOutcome[]; bWins: WhatIfOutcome[] } | null>(null)
  const [error, setError] = useState(false)
  const [step, setStep] = useState(STEPS / 2 - 1)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setData(null)
    setError(false)
    fetchWhatIf(playerA.id, playerB.id)
      .then(d => { if (!cancelled) setData(d) })
      .catch(() => { if (!cancelled) setError(true) })
    return () => { cancelled = true }
  }, [open, playerA.id, playerB.id, playerA.eloRating, playerB.eloRating])

  useEffect(() => {
    if (focus) setStep(stepFor(focus.scoreA, focus.scoreB))
  }, [focus])

  const all = useMemo(() => (data ? Array.from({ length: STEPS }, (_, i) => outcomeAt(i, data)) : []), [data])
  const [minAbs, maxAbs] = useMemo(() => {
    const sizes = all.map(o => Math.abs(o.aDelta))
    return sizes.length ? [Math.min(...sizes), Math.max(...sizes)] : [0, 1]
  }, [all])

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full mt-2 py-2 rounded-lg bg-purple-500/10 text-purple-300 text-xs font-semibold hover:bg-purple-500/20 transition-colors"
      >
        🧮 What if…? See the points for any score
      </button>
    )
  }

  const o = all[step]
  const upset = o ? (o.aWins ? playerA.eloRating < playerB.eloRating : playerB.eloRating < playerA.eloRating) : false

  return (
    <div className="mt-2 rounded-xl border border-purple-500/30 bg-gradient-to-b from-purple-500/10 to-transparent p-3">
      <style>{CSS}</style>
      <div className="flex items-center justify-between">
        <div className="text-[10px] uppercase tracking-wider text-purple-300 font-semibold">🧮 What if the score is…</div>
        <button type="button" onClick={() => setOpen(false)} className="text-xs text-gray-500 hover:text-gray-300">Hide</button>
      </div>

      {error && <div className="py-6 text-center text-sm text-gray-500">Couldn't load the points. Try again later.</div>}
      {!error && !o && <div className="my-3 h-28 rounded-lg bg-white/5 animate-pulse" />}

      {o && (
        <>
          <div className="mt-2 flex items-start gap-2">
            <Side name={playerA.displayName} delta={o.aDelta} winner={o.aWins} align="left" />
            <div className="text-center shrink-0 pt-1">
              <div className="font-display font-black text-3xl text-white whitespace-nowrap">
                <span className={o.aWins ? 'text-accent' : ''}>{o.aScore}</span>
                <span className="text-gray-500 mx-1">–</span>
                <span className={!o.aWins ? 'text-accent' : ''}>{o.bScore}</span>
              </div>
              <div key={step} className="text-xs text-purple-200 mt-0.5" style={{ animation: 'whatif-pop 0.3s ease-out both' }}>{vibe(o, upset)}</div>
            </div>
            <Side name={playerB.displayName} delta={o.bDelta} winner={!o.aWins} align="right" />
          </div>

          {/* Swing chart: each bar is one result, height = what it does to the left player */}
          <div className="mt-3 flex items-center gap-[2px] h-16" role="listbox" aria-label="Pick a score">
            {all.map((x, i) => {
              const h = 20 + (maxAbs === minAbs ? 1 : (Math.abs(x.aDelta) - minAbs) / (maxAbs - minAbs)) * 80
              const selected = i === step
              return (
                <button
                  key={i}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  aria-label={`${x.aScore}–${x.bScore}`}
                  onClick={() => setStep(i)}
                  className="flex-1 h-full flex flex-col justify-center"
                >
                  <div className="h-1/2 flex items-end">
                    {x.aDelta > 0 && <div className={`w-full rounded-t-sm transition-all ${selected ? 'bg-success' : 'bg-success/35'}`} style={{ height: `${h}%` }} />}
                  </div>
                  <div className="h-1/2 flex items-start">
                    {x.aDelta < 0 && <div className={`w-full rounded-b-sm transition-all ${selected ? 'bg-error' : 'bg-error/35'}`} style={{ height: `${h}%` }} />}
                  </div>
                </button>
              )
            })}
          </div>

          <input
            type="range"
            min={0}
            max={STEPS - 1}
            value={step}
            onChange={e => setStep(Number(e.target.value))}
            className="w-full mt-1 accent-purple-400"
            aria-label="Score"
          />
          <div className="flex justify-between text-[10px] text-gray-500 -mt-0.5">
            <span><bdi>{playerA.displayName}</bdi> 11–0</span>
            <span>11–9 · 9–11</span>
            <span><bdi>{playerB.displayName}</bdi> 11–0</span>
          </div>
          <div className="text-[10px] text-gray-600 mt-1.5 text-center">Exact points if played now · deuce (12–10…) counts like 11–9</div>
        </>
      )}
    </div>
  )
}
