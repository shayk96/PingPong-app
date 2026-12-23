import { useState, useMemo, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { usePlayers } from '../hooks/usePlayers'
import { useMatches } from '../hooks/useMatches'
import { useSeason } from '../hooks/useSeason'
import { useLeaderboard, activePlayerIds } from '../hooks/useStats'
import { isRetiredIn } from '../lib/seasons'
import { validateMatch, applyScoreInput, type ScoreSide } from '../lib/validation'
import {
  fetchCups,
  createCup,
  setCupStatus,
  saveCupResult,
  removeCupResult,
  setCupOrder,
  enableCupPlacement,
  type Cup as CupData,
} from '../lib/api'
import {
  drawCup,
  buildBracket,
  roundLabel,
  ordinal,
  isVisible,
  playOrder,
  placesFrom,
  GROUP_GAMES_PER_PAIR,
  type CupBracket,
  type CupMatchView,
  type CupSection,
  type CupSlot,
} from '../lib/cup'
import { isCupMuted, playCupSound, setCupMuted, unlockCupSound } from '../lib/cupSounds'
import { Button, Modal, ConfirmModal, ToastContainer, useToast } from '../components/ui'
import type { User, NewMatchInput } from '../types'

const CARD_HEIGHT = 56
const ROW_GAP = 12

export default function Cup() {
  const navigate = useNavigate()
  const { players, refresh: refreshPlayers } = usePlayers()
  const { matches, createMatch, deleteMatch } = useMatches()
  const { currentSeason } = useSeason()
  const seasonNumber = currentSeason?.seasonNumber
  const table = useLeaderboard(players, matches, true, seasonNumber)
  const { toasts, showToast, removeToast } = useToast()

  const [cups, setCups] = useState<CupData[] | null>(null)
  const [viewingId, setViewingId] = useState<string | null>(null)

  const loadCups = useCallback(async () => {
    try {
      setCups(await fetchCups())
    } catch {
      showToast('Failed to load cups', 'error')
      setCups([])
    }
  }, [])

  useEffect(() => { loadCups() }, [loadCups])

  const playersById = useMemo(() => new Map(players.map(p => [p.id, p])), [players])
  const openCup = cups?.find(c => c.status === 'active' || c.status === 'paused') ?? null
  const pastCups = cups?.filter(c => c !== openCup) ?? []
  const viewing = pastCups.find(c => c.id === viewingId) ?? null

  const replaceCup = (cup: CupData) =>
    setCups(prev => (prev ? prev.map(c => (c.id === cup.id ? cup : c)) : [cup]))

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 animate-fade-in">
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-1 text-sm text-gray-400 hover:text-white transition-colors mb-4"
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
        Back
      </button>

      <h1 className="text-2xl font-display font-bold text-white mb-1">🏅 Cup</h1>
      <p className="text-sm text-gray-400 mb-5">
        Knockout bracket. Every cup game is a normal match and counts in the season.
      </p>

      {cups === null ? (
        <div className="text-center text-gray-400 py-10">Loading…</div>
      ) : openCup ? (
        <CupRunner
          cup={openCup}
          playersById={playersById}
          onCupChange={replaceCup}
          reload={loadCups}
          createMatch={createMatch}
          deleteMatch={deleteMatch}
          refreshPlayers={refreshPlayers}
          showToast={showToast}
        />
      ) : (
        <CupSetup
          players={players}
          matches={matches}
          seasonNumber={seasonNumber}
          tableOrder={table.map(e => e.user.id)}
          defaultName={`Cup #${(cups?.length ?? 0) + 1}`}
          onCreated={cup => setCups(prev => [cup, ...(prev ?? [])])}
          showToast={showToast}
        />
      )}

      {pastCups.length > 0 && (
        <div className="mt-8">
          <h2 className="text-sm font-medium text-gray-400 mb-2">Past cups</h2>
          <div className="space-y-1.5">
            {pastCups.map(c => {
              const champ = c.status === 'completed'
                ? buildBracket(c.slots, c.results, c.placementMatches).places.get(1)
                : undefined
              return (
                <button
                  key={c.id}
                  onClick={() => setViewingId(viewingId === c.id ? null : c.id)}
                  className={`w-full flex items-center justify-between bg-background-light rounded-xl px-4 py-2.5 border text-sm transition-colors ${
                    viewingId === c.id ? 'border-accent/50' : 'border-background-lighter hover:border-gray-600'
                  }`}
                >
                  <span className="text-white font-medium">{c.name}</span>
                  <span className="text-gray-400">
                    {c.status === 'cancelled'
                      ? 'Cancelled'
                      : `🏆 ${champ ? playersById.get(champ)?.displayName ?? '?' : '—'}`}
                    <span className="ml-2 text-gray-500">{new Date(c.createdAt).toLocaleDateString()}</span>
                  </span>
                </button>
              )
            })}
          </div>
          {viewing && (
            <div className="mt-4">
              <CupBoard
                bracket={buildBracket(viewing.slots, viewing.results, viewing.placementMatches)}
                cup={viewing}
                playersById={playersById}
              />
            </div>
          )}
        </div>
      )}

      <ToastContainer toasts={toasts} removeToast={removeToast} />
    </div>
  )
}

// ============ Setup ============

function CupSetup({
  players,
  matches,
  seasonNumber,
  tableOrder,
  defaultName,
  onCreated,
  showToast,
}: {
  players: User[]
  matches: ReturnType<typeof useMatches>['matches']
  seasonNumber: number | undefined
  tableOrder: string[]
  defaultName: string
  onCreated: (cup: CupData) => void
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void
}) {
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [placementMatches, setPlacementMatches] = useState(false)
  const [draw, setDraw] = useState<(string | null)[] | null>(null)
  const [saving, setSaving] = useState(false)

  const eligible = useMemo(() => players.filter(p => !isRetiredIn(p, seasonNumber)), [players, seasonNumber])
  const activeIds = useMemo(() => activePlayerIds(players, matches, seasonNumber), [players, matches, seasonNumber])
  const active = eligible.filter(p => activeIds.has(p.id)).sort((a, b) => a.displayName.localeCompare(b.displayName))
  const inactive = eligible.filter(p => !activeIds.has(p.id)).sort((a, b) => a.displayName.localeCompare(b.displayName))
  const playersById = useMemo(() => new Map(players.map(p => [p.id, p])), [players])

  // League-table order first, then anyone not on the table by ELO
  const seeded = useMemo(() => {
    const pos = new Map(tableOrder.map((id, i) => [id, i]))
    return [...selected].sort((a, b) => {
      const pa = pos.get(a) ?? Infinity
      const pb = pos.get(b) ?? Infinity
      if (pa !== pb) return pa - pb
      return (playersById.get(b)?.eloRating ?? 0) - (playersById.get(a)?.eloRating ?? 0)
    })
  }, [selected, tableOrder, playersById])

  const toggle = (id: string) => {
    setDraw(null)
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleStart = async () => {
    if (!draw) return
    unlockCupSound()
    setSaving(true)
    try {
      const cup = await createCup({
        name: name.trim() || defaultName,
        seedIds: seeded.slice(0, 4),
        slots: draw,
        placementMatches,
      })
      onCreated(cup)
      playCupSound('start')
      showToast('Cup started!', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to start cup', 'error')
    } finally {
      setSaving(false)
    }
  }

  const previewCup = draw && {
    seedIds: seeded.slice(0, 4),
    placementMatches,
  }

  const PlayerChip = ({ p }: { p: User }) => {
    const on = selected.has(p.id)
    return (
      <button
        onClick={() => toggle(p.id)}
        className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${
          on
            ? 'bg-accent/20 border-accent text-white'
            : 'bg-background border-background-lighter text-gray-300 hover:border-gray-500'
        }`}
      >
        {on ? '✓ ' : ''}{p.displayName}
      </button>
    )
  }

  return (
    <div className="space-y-5">
      <div className="bg-background-light rounded-2xl p-4 border border-background-lighter space-y-4">
        <input
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder={defaultName}
          maxLength={60}
          className="w-full bg-background border border-background-lighter rounded-xl px-3 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-accent"
        />

        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium text-gray-300">Active players</span>
            <div className="flex gap-3 text-xs">
              <button
                className="text-accent hover:underline"
                onClick={() => { setDraw(null); setSelected(new Set([...selected, ...active.map(p => p.id)])) }}
              >
                Select all
              </button>
              <button className="text-gray-400 hover:underline" onClick={() => { setDraw(null); setSelected(new Set()) }}>
                Clear
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {active.map(p => <PlayerChip key={p.id} p={p} />)}
            {active.length === 0 && <span className="text-xs text-gray-500">No active players this season yet.</span>}
          </div>
        </div>

        {inactive.length > 0 && (
          <div>
            <div className="text-sm font-medium text-gray-400 mb-2">Inactive players</div>
            <div className="flex flex-wrap gap-2">
              {inactive.map(p => <PlayerChip key={p.id} p={p} />)}
            </div>
          </div>
        )}

        <label className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={placementMatches}
            onChange={e => { setPlacementMatches(e.target.checked); setDraw(null) }}
            className="w-4 h-4 accent-accent"
          />
          Also play for 3–4, 5–6, 7–8… places
        </label>

        <div className="text-xs text-gray-500">
          {selected.size} selected. The top 4 by league table are seeded apart and can only meet from the
          semi-finals on; everyone else is drawn at random.
        </div>

        <Button fullWidth disabled={selected.size < 3} onClick={() => { playCupSound('draw'); setDraw(drawCup(seeded)) }}>
          {draw ? '🎲 Re-draw' : '🎲 Draw bracket'}
        </Button>
      </div>

      {draw && previewCup && (
        <div className="space-y-4">
          <CupBoard
            bracket={buildBracket(draw, {}, placementMatches)}
            cup={previewCup}
            playersById={playersById}
          />
          <Button fullWidth size="lg" loading={saving} onClick={handleStart}>
            Start cup
          </Button>
        </div>
      )}
    </div>
  )
}

// ============ Running cup ============

function CupRunner({
  cup,
  playersById,
  onCupChange,
  reload,
  createMatch,
  deleteMatch,
  refreshPlayers,
  showToast,
}: {
  cup: CupData
  playersById: Map<string, User>
  onCupChange: (cup: CupData) => void
  reload: () => Promise<void>
  createMatch: ReturnType<typeof useMatches>['createMatch']
  deleteMatch: ReturnType<typeof useMatches>['deleteMatch']
  refreshPlayers: () => void
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void
}) {
  const bracket = useMemo(() => buildBracket(cup.slots, cup.results, cup.placementMatches), [cup])
  const [scoring, setScoring] = useState<CupMatchView | null>(null)
  const [confirm, setConfirm] = useState<'cancel' | 'undo' | 'placement' | null>(null)
  const addPlacement = async () => {
    unlockCupSound()
    setBusy(true)
    try {
      onCupChange(await enableCupPlacement(cup.id))
      playCupSound('draw')
      showToast('Consolation games added — losers keep playing for their places', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add placement games', 'error')
    } finally {
      setBusy(false)
      setConfirm(null)
    }
  }
  const [busy, setBusy] = useState(false)

  const name = (id: CupSlot) => (id ? playersById.get(id)?.displayName ?? '?' : '')
  const running = cup.status === 'active'
  const upNext = playOrder(cup.id, bracket.sections.flatMap(s => s.rounds.flat()).filter(m => m.ready), cup.order)
  const later = useMemo(() => {
    const custom = cup.order ?? []
    const pos = (key: string) => {
      const i = custom.indexOf(key)
      return i < 0 ? Infinity : i
    }
    return laterGames(bracket).sort((x, y) => pos(x.key) - pos(y.key))
  }, [bracket, cup.order])
  const move = async (list: 'next' | 'later', index: number, delta: -1 | 1) => {
    const nextKeys = upNext.map(m => m.key)
    const laterKeys = later.map(m => m.key)
    const keys = list === 'next' ? nextKeys : laterKeys
    const target = index + delta
    if (target < 0 || target >= keys.length) return
    ;[keys[index], keys[target]] = [keys[target], keys[index]]
    const queued = [...nextKeys, ...laterKeys]
    const order = [...queued, ...(cup.order ?? []).filter(k => !queued.includes(k))]
    const before = cup
    onCupChange({ ...cup, order })
    playCupSound('tap')
    try {
      onCupChange(await setCupOrder(cup.id, order))
    } catch (err) {
      onCupChange(before)
      showToast(err instanceof Error ? err.message : 'Failed to reorder games', 'error')
    }
  }
  const [muted, setMuted] = useState(isCupMuted)
  const toggleMute = () => {
    setCupMuted(!muted)
    setMuted(!muted)
    if (muted) playCupSound('tap')
  }
  const pick = (m: CupMatchView) => {
    playCupSound('tap')
    setScoring(m)
  }
  const lastResult = Object.entries(cup.results).sort((a, b) => b[1].at.localeCompare(a[1].at))[0]

  const changeStatus = async (status: CupData['status']) => {
    unlockCupSound()
    setBusy(true)
    try {
      onCupChange(await setCupStatus(cup.id, status))
      playCupSound(status === 'paused' ? 'pause' : status === 'active' ? 'resume' : 'cancel')
      if (status === 'cancelled') await reload()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update cup', 'error')
    } finally {
      setBusy(false)
      setConfirm(null)
    }
  }

  const handleScore = async (m: CupMatchView, input: NewMatchInput) => {
    const created = await createMatch(input)
    const aWon = input.playerAScore > input.playerBScore
    let updated: CupData
    try {
      updated = await saveCupResult(cup.id, m.key, {
        matchId: created.id,
        winnerId: aWon ? input.playerAId : input.playerBId,
        loserId: aWon ? input.playerBId : input.playerAId,
        winnerScore: Math.max(input.playerAScore, input.playerBScore),
        loserScore: Math.min(input.playerAScore, input.playerBScore),
      })
    } catch (err) {
      await deleteMatch(created.id).catch(() => {})
      await reload()
      throw err
    }
    refreshPlayers()
    const next = buildBracket(updated.slots, updated.results, updated.placementMatches)
    if (next.finished) {
      updated = await setCupStatus(cup.id, 'completed')
      playCupSound('champion')
      showToast(`🏆 ${name(next.places.get(1))} wins the cup!`, 'success')
    } else {
      const loserId = aWon ? input.playerBId : input.playerAId
      const stillPlaying = next.sections.flatMap(s => s.rounds.flat())
        .some(x => !x.result && !x.bye && (x.a === loserId || x.b === loserId))
      playCupSound(stillPlaying ? 'score' : 'knockout')
      const finalPlace = [...next.places.entries()].find(([, id]) => id === loserId)?.[0]
      showToast(
        stillPlaying ? 'Result saved' : finalPlace ? `${name(loserId)} finishes ${ordinal(finalPlace)}` : `${name(loserId)} is out 💀`,
        'success',
      )
    }
    onCupChange(updated)
    setScoring(null)
  }

  const handleUndo = async () => {
    if (!lastResult) return
    const [key, result] = lastResult
    unlockCupSound()
    setBusy(true)
    try {
      await deleteMatch(result.matchId)
      onCupChange(await removeCupResult(cup.id, key))
      playCupSound('undo')
      refreshPlayers()
      showToast('Last cup game undone', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to undo', 'error')
    } finally {
      setBusy(false)
      setConfirm(null)
    }
  }

  return (
    <div className="space-y-5">
      <div className="bg-background-light rounded-2xl p-4 border border-background-lighter">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-lg font-bold text-white">{cup.name}</div>
            <div className={`text-xs font-semibold uppercase tracking-wider ${running ? 'text-green-400' : 'text-yellow-400'}`}>
              {running ? '● Running' : '⏸ Paused'}
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={toggleMute}
              className="px-2 rounded-lg border border-background-lighter text-lg hover:bg-background-lighter transition-colors"
              aria-label={muted ? 'Turn sound on' : 'Mute sound'}
              title={muted ? 'Turn sound on' : 'Mute sound'}
            >
              {muted ? '🔇' : '🔊'}
            </button>
            {running ? (
              <Button size="sm" variant="secondary" loading={busy} onClick={() => changeStatus('paused')}>⏸ Pause</Button>
            ) : (
              <Button size="sm" loading={busy} onClick={() => changeStatus('active')}>▶ Continue</Button>
            )}
            <Button size="sm" variant="danger" disabled={busy} onClick={() => setConfirm('cancel')}>Cancel cup</Button>
          </div>
        </div>
        {!running && (
          <p className="text-xs text-gray-400 mt-3">The cup is paused — press Continue to keep playing where you left off.</p>
        )}
        {!cup.placementMatches && (
          <button
            type="button"
            onClick={() => setConfirm('placement')}
            disabled={busy}
            className="mt-3 w-full py-2 rounded-lg bg-accent/10 text-accent text-xs font-semibold hover:bg-accent/20 transition-colors disabled:opacity-50"
          >
            🛟 Add consolation games (play for 3–4, 5–6, 7–8… places)
          </button>
        )}
      </div>

      {running && upNext.length > 0 && (
        <div>
          <h3 className="text-sm font-medium text-gray-400 mb-2">Up next — tap to enter the score{upNext.length > 1 && ', arrows to change the order'}</h3>
          <div className="space-y-1.5">
            {upNext.map((m, i) => (
              <div key={m.key} className="flex items-stretch gap-1.5">
                <button
                  onClick={() => pick(m)}
                  className={`flex-1 min-w-0 flex items-center justify-between gap-2 bg-background-light rounded-xl px-4 py-3 border transition-colors text-sm ${
                    i === 0 ? 'border-accent' : 'border-accent/40 hover:border-accent'
                  }`}
                >
                  <span className="text-white font-medium truncate">
                    {i === 0 && <span className="text-[10px] font-bold text-accent mr-1.5">NOW</span>}
                    {name(m.a)} <span className="text-accent mx-1">vs</span> {name(m.b)}
                  </span>
                  <span className="text-xs text-gray-400 shrink-0">{labelForKey(bracket, m.key)}</span>
                </button>
                {upNext.length > 1 && (
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      onClick={() => move('next', i, -1)}
                      disabled={i === 0}
                      className="flex-1 w-9 rounded-lg bg-background-light border border-background-lighter text-gray-300 text-xs hover:text-white hover:border-gray-500 disabled:opacity-25"
                      aria-label="Play earlier"
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      onClick={() => move('next', i, 1)}
                      disabled={i === upNext.length - 1}
                      className="flex-1 w-9 rounded-lg bg-background-light border border-background-lighter text-gray-300 text-xs hover:text-white hover:border-gray-500 disabled:opacity-25"
                      aria-label="Play later"
                    >
                      ▼
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {later.length > 0 && (
        <div>
          <h3 className="text-sm font-medium text-gray-400 mb-2">Later — waiting for results{later.length > 1 && ', arrows to change the order'}</h3>
          <div className="space-y-1.5">
            {later.map((m, i) => (
              <div key={m.key} className="flex items-stretch gap-1.5">
                <div className="flex-1 min-w-0 flex items-center justify-between gap-2 bg-background-light/60 rounded-xl px-4 py-2.5 border border-dashed border-background-lighter text-sm">
                  <span className="min-w-0 truncate">
                    <span className={m.a ? 'text-gray-200 font-medium' : 'text-gray-500 italic'}>{sideLabel(bracket, m.a, m.fromA, name)}</span>
                    <span className="text-gray-600 mx-1.5">vs</span>
                    <span className={m.b ? 'text-gray-200 font-medium' : 'text-gray-500 italic'}>{sideLabel(bracket, m.b, m.fromB, name)}</span>
                  </span>
                  <span className="text-xs text-gray-500 shrink-0">{labelForKey(bracket, m.key)}</span>
                </div>
                {later.length > 1 && (
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      onClick={() => move('later', i, -1)}
                      disabled={i === 0}
                      className="flex-1 w-9 rounded-lg bg-background-light border border-background-lighter text-gray-300 text-xs hover:text-white hover:border-gray-500 disabled:opacity-25"
                      aria-label="Play earlier"
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      onClick={() => move('later', i, 1)}
                      disabled={i === later.length - 1}
                      className="flex-1 w-9 rounded-lg bg-background-light border border-background-lighter text-gray-300 text-xs hover:text-white hover:border-gray-500 disabled:opacity-25"
                      aria-label="Play later"
                    >
                      ▼
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <CupBoard
        bracket={bracket}
        cup={cup}
        playersById={playersById}
        onPick={running ? pick : undefined}
      />

      {lastResult && (
        <button
          onClick={() => setConfirm('undo')}
          disabled={busy}
          className="text-xs text-gray-400 hover:text-white underline"
        >
          Undo last cup game ({name(lastResult[1].winnerId)} {lastResult[1].winnerScore}–{lastResult[1].loserScore} {name(lastResult[1].loserId)})
        </button>
      )}

      {scoring && (
        <ScoreModal
          match={scoring}
          title={labelForKey(bracket, scoring.key)}
          playerA={playersById.get(scoring.a!)!}
          playerB={playersById.get(scoring.b!)!}
          onClose={() => setScoring(null)}
          onSubmit={input => handleScore(scoring, input)}
        />
      )}

      <ConfirmModal
        isOpen={confirm === 'placement'}
        onClose={() => setConfirm(null)}
        onConfirm={addPlacement}
        title="Add consolation games?"
        message="Players who lose keep playing for their final place. The main bracket and every game already played stay exactly as they are. This can't be turned off again for this cup."
        confirmText="Add them"
        loading={busy}
      />
      <ConfirmModal
        isOpen={confirm === 'cancel'}
        onClose={() => setConfirm(null)}
        onConfirm={() => changeStatus('cancelled')}
        title="Cancel cup?"
        message="The cup will be closed. Games already played stay in the season."
        confirmText="Cancel cup"
        confirmVariant="danger"
        loading={busy}
      />
      <ConfirmModal
        isOpen={confirm === 'undo'}
        onClose={() => setConfirm(null)}
        onConfirm={handleUndo}
        title="Undo last cup game?"
        message="The game is deleted from the season and its ELO change is reverted."
        confirmText="Undo"
        confirmVariant="danger"
        loading={busy}
      />
    </div>
  )
}

/** Games still waiting for a player, soonest first (fewest unplayed games before them) */
function laterGames(bracket: CupBracket): CupMatchView[] {
  const all = bracket.sections.flatMap(s => s.rounds.flat())
  const byKey = new Map(all.map(m => [m.key, m]))
  const memo = new Map<string, number>()
  const wait = (m: CupMatchView): number => {
    if (memo.has(m.key)) return memo.get(m.key)!
    memo.set(m.key, 0)
    const side = (id: CupSlot, from?: string) => {
      if (id !== undefined || !from) return 0
      const src = byKey.get(from.slice(2))
      return src && !src.result ? 1 + wait(src) : 0
    }
    const w = Math.max(side(m.a, m.fromA), side(m.b, m.fromB))
    memo.set(m.key, w)
    return w
  }
  return all
    .filter(m => !m.bye && !m.result && !m.ready && isVisible(m))
    .sort((x, y) => wait(x) - wait(y) || placesFrom(y.key) - placesFrom(x.key))
}

/** A side of a game: the player if known, otherwise where they'll come from */
function sideLabel(bracket: CupBracket, id: CupSlot, from: string | undefined, name: (id: CupSlot) => string): string {
  if (id) return name(id)
  if (id === null) return 'bye'
  if (!from) return 'TBD'
  const key = from.slice(2)
  const word = from.startsWith('W:') ? 'Winner' : 'Loser'
  const src = bracket.sections.flatMap(s => s.rounds.flat()).find(m => m.key === key)
  if (src?.a && src?.b) return `${word} ${name(src.a)}/${name(src.b)}`
  return `${word} of ${labelForKey(bracket, key)}`
}

function labelForKey(bracket: CupBracket, key: string): string {
  for (const s of bracket.sections) {
    const round = s.rounds.findIndex(r => r.some(m => m.key === key))
    if (round >= 0) return roundLabel(s, round)
  }
  return ''
}

// ============ Score entry ============

function ScoreModal({
  match,
  title,
  playerA,
  playerB,
  onClose,
  onSubmit,
}: {
  match: CupMatchView
  title: string
  playerA: User
  playerB: User
  onClose: () => void
  onSubmit: (input: NewMatchInput) => Promise<void>
}) {
  const [scoreA, setScoreA] = useState('')
  const [scoreB, setScoreB] = useState('')
  const [autoSide, setAutoSide] = useState<ScoreSide | null>(null)
  const typeScore = (side: ScoreSide, value: string) => {
    const next = applyScoreInput(side, value, { A: scoreA, B: scoreB }, autoSide)
    setScoreA(next.scores.A)
    setScoreB(next.scores.B)
    setAutoSide(next.autoSide)
  }
  const [luckyA, setLuckyA] = useState('')
  const [luckyB, setLuckyB] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async () => {
    const input: NewMatchInput = {
      playerAId: match.a!,
      playerBId: match.b!,
      playerAScore: parseInt(scoreA) || 0,
      playerBScore: parseInt(scoreB) || 0,
      matchType: 11,
      playerALuckyPoints: parseInt(luckyA) || 0,
      playerBLuckyPoints: parseInt(luckyB) || 0,
    }
    if (input.playerALuckyPoints! > input.playerAScore || input.playerBLuckyPoints! > input.playerBScore) {
      setError("Lucky points can't exceed the score")
      return
    }
    const validation = validateMatch(input)
    if (!validation.isValid) {
      setError(validation.error || 'Invalid score')
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSubmit(input)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save')
      setSaving(false)
    }
  }

  const scoreClass = 'w-full bg-background border border-background-lighter rounded-xl px-3 py-3 text-white text-center text-2xl font-bold focus:outline-none focus:ring-2 focus:ring-accent'
  const luckyClass = 'w-full bg-background border border-background-lighter rounded-lg px-2 py-1.5 text-yellow-400 text-center text-sm font-medium focus:outline-none focus:ring-1 focus:ring-yellow-500/50'

  return (
    <Modal isOpen onClose={onClose} title={title}>
      <div className="flex items-center gap-4 mb-4">
        <div className="flex-1 text-center">
          <div className="text-white font-bold text-lg">{playerA.displayName}</div>
          <div className="text-xs text-gray-400">{playerA.eloRating} ELO</div>
        </div>
        <div className="text-accent font-display font-bold text-sm">VS</div>
        <div className="flex-1 text-center">
          <div className="text-white font-bold text-lg">{playerB.displayName}</div>
          <div className="text-xs text-gray-400">{playerB.eloRating} ELO</div>
        </div>
      </div>
      <div className="grid gap-3 items-center" style={{ gridTemplateColumns: '1fr auto 1fr' }}>
        <input type="number" min="0" max="30" value={scoreA} onChange={e => typeScore('A', e.target.value)} className={scoreClass} placeholder="0" autoFocus />
        <span className="text-gray-500 font-medium">–</span>
        <input type="number" min="0" max="30" value={scoreB} onChange={e => typeScore('B', e.target.value)} className={scoreClass} placeholder="0"
          onKeyDown={e => { if (e.key === 'Enter' && scoreA && scoreB) submit() }} />
      </div>
      <div className="mt-2 grid gap-3 items-center" style={{ gridTemplateColumns: '1fr auto 1fr' }}>
        <input type="number" min="0" max="30" value={luckyA} onChange={e => setLuckyA(e.target.value)} className={luckyClass} placeholder="0" title="Lucky points" />
        <span className="text-yellow-500 text-xs">&#9733;</span>
        <input type="number" min="0" max="30" value={luckyB} onChange={e => setLuckyB(e.target.value)} className={luckyClass} placeholder="0" title="Lucky points" />
      </div>
      {error && (
        <div className="mt-3 bg-error/10 border border-error/30 rounded-xl p-3 text-error text-sm text-center">{error}</div>
      )}
      <Button fullWidth className="mt-4" loading={saving} disabled={!scoreA || !scoreB} onClick={submit}>
        Save result
      </Button>
    </Modal>
  )
}

// ============ Bracket graph ============

function CupBoard({
  bracket,
  cup,
  playersById,
  onPick,
}: {
  bracket: CupBracket
  cup: Pick<CupData, 'seedIds' | 'placementMatches'>
  playersById: Map<string, User>
  onPick?: (m: CupMatchView) => void
}) {
  const sections = bracket.sections.filter(s => s.rounds.some(r => r.some(m => isVisible(m) && !m.bye)))
  return (
    <div className="space-y-5">
      {bracket.finished && <FinalPlaces bracket={bracket} cup={cup} playersById={playersById} />}
      {sections.map(s => (
        <div key={s.lo}>
          <h3 className="text-sm font-medium text-gray-400 mb-2">
            {s.lo === 1 ? 'Main bracket' : s.group ? `Places ${s.lo}–${s.hi} · mini-league` : `Places ${s.lo}–${s.hi}`}
          </h3>
          {s.group
            ? <GroupView section={s} seedIds={cup.seedIds} playersById={playersById} onPick={onPick} />
            : <BracketGraph section={s} seedIds={cup.seedIds} playersById={playersById} onPick={onPick} />}
        </div>
      ))}
    </div>
  )
}

/** Three players for three places: everyone plays everyone, ranked by wins then point difference */
function GroupView({
  section,
  seedIds,
  playersById,
  onPick,
}: {
  section: CupSection
  seedIds: string[]
  playersById: Map<string, User>
  onPick?: (m: CupMatchView) => void
}) {
  const rows = section.group!
  const games = section.rounds[0]
  const done = games.every(g => g.result)
  const name = (id: CupSlot) => (id ? playersById.get(id)?.displayName ?? '?' : 'TBD')
  return (
    <div className="space-y-3">
      <div className="bg-background-light rounded-xl border border-background-lighter overflow-hidden">
        <div className="grid grid-cols-[2rem_1fr_2.5rem_2.5rem_3rem] px-3 py-1.5 text-[10px] uppercase tracking-wider text-gray-500 border-b border-background-lighter">
          <span>#</span><span>Player</span><span className="text-center">W</span><span className="text-center">L</span><span className="text-right">+/−</span>
        </div>
        {rows.map((r, i) => {
          const diff = r.pointsFor - r.pointsAgainst
          return (
            <div key={r.id ?? `tbd-${i}`} className="grid grid-cols-[2rem_1fr_2.5rem_2.5rem_3rem] items-center px-3 py-2 text-sm">
              <span className={done ? 'text-accent font-bold' : 'text-gray-500'}>{ordinal(section.lo + i)}</span>
              <span className={`truncate ${r.id ? 'text-white' : 'text-gray-500'}`}>{name(r.id)}</span>
              <span className="text-center text-success tabular-nums">{r.wins}</span>
              <span className="text-center text-error tabular-nums">{r.losses}</span>
              <span className={`text-right tabular-nums ${diff > 0 ? 'text-success' : diff < 0 ? 'text-error' : 'text-gray-400'}`}>{diff > 0 ? '+' : ''}{diff}</span>
            </div>
          )
        })}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {games.map(m => (
          <MatchBox key={m.key} m={m} seedIds={seedIds} playersById={playersById} onPick={onPick} />
        ))}
      </div>
      <p className="text-[11px] text-gray-500">Each pair plays {GROUP_GAMES_PER_PAIR}×. Ranked by wins, then point difference, then points scored.</p>
    </div>
  )
}

function BracketGraph({
  section,
  seedIds,
  playersById,
  onPick,
}: {
  section: CupSection
  seedIds: string[]
  playersById: Map<string, User>
  onPick?: (m: CupMatchView) => void
}) {
  const height = section.rounds[0].length * (CARD_HEIGHT + ROW_GAP)
  return (
    <div className="overflow-x-auto pb-2 -mx-4 px-4">
      <div className="flex gap-6 min-w-max">
        {section.rounds.map((round, r) => {
          const isLast = r === section.rounds.length - 1
          const groups: CupMatchView[][] = isLast ? [round] : []
          if (!isLast) for (let i = 0; i < round.length; i += 2) groups.push(round.slice(i, i + 2))
          return (
            <div key={r} className="w-44 flex flex-col">
              <div className="text-[11px] uppercase tracking-wider text-gray-500 text-center mb-2">
                {roundLabel(section, r)}
              </div>
              <div className="flex flex-col" style={{ height }}>
                {groups.map((group, g) => (
                  <div key={g} className="flex-1 flex flex-col relative">
                    {group.map(m => (
                      <div key={m.key} className="flex-1 flex items-center relative">
                        {r > 0 && <div className="absolute -left-3 top-1/2 w-3 border-t border-background-lighter" />}
                        <MatchBox m={m} seedIds={seedIds} playersById={playersById} onPick={onPick} />
                      </div>
                    ))}
                    {!isLast && group.length === 2 && (
                      <div className="absolute -right-3 top-1/4 bottom-1/4 w-3 border-t border-b border-r border-background-lighter rounded-r" />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function MatchBox({
  m,
  seedIds,
  playersById,
  onPick,
}: {
  m: CupMatchView
  seedIds: string[]
  playersById: Map<string, User>
  onPick?: (m: CupMatchView) => void
}) {
  if (!isVisible(m)) return <div style={{ height: CARD_HEIGHT }} className="w-full" />
  const clickable = !!onPick && m.ready
  const row = (id: CupSlot, score: number | undefined) => {
    const seed = id ? seedIds.indexOf(id) + 1 : 0
    const won = !!id && m.winner === id && (m.result || m.bye)
    const lost = !!id && m.loser === id && !!m.result
    return (
      <div className={`flex items-center justify-between px-2 h-1/2 text-xs ${won ? 'text-white font-semibold' : lost ? 'text-gray-500' : 'text-gray-300'}`}>
        <span className="truncate flex items-center gap-1">
          {seed > 0 && <span className="text-[10px] text-accent font-bold">{seed}</span>}
          {id === null ? <span className="italic text-gray-500">bye</span> : id === undefined ? <span className="text-gray-500">TBD</span> : playersById.get(id)?.displayName ?? '?'}
        </span>
        {score !== undefined && <span className="tabular-nums ml-1">{score}</span>}
      </div>
    )
  }
  const scoreOf = (id: CupSlot) =>
    !m.result || !id ? undefined : id === m.result.winnerId ? m.result.winnerScore : m.result.loserScore
  return (
    <button
      type="button"
      disabled={!clickable}
      onClick={() => clickable && onPick!(m)}
      style={{ height: CARD_HEIGHT }}
      className={`w-full flex flex-col rounded-lg border bg-background-light divide-y divide-background-lighter overflow-hidden text-left ${
        clickable ? 'border-accent/60 hover:border-accent cursor-pointer' : m.bye ? 'border-background-lighter opacity-60' : 'border-background-lighter cursor-default'
      }`}
    >
      {row(m.a, scoreOf(m.a))}
      {row(m.b, scoreOf(m.b))}
    </button>
  )
}

function FinalPlaces({
  bracket,
  cup,
  playersById,
}: {
  bracket: CupBracket
  cup: Pick<CupData, 'placementMatches'>
  playersById: Map<string, User>
}) {
  const name = (id: CupSlot) => (id ? playersById.get(id)?.displayName ?? '?' : '')
  const medal = (p: number) => (p === 1 ? '🏆' : p === 2 ? '🥈' : p === 3 ? '🥉' : ordinal(p))

  let rows: { label: string; names: string[] }[]
  if (cup.placementMatches) {
    rows = [...bracket.places.entries()]
      .filter(([, id]) => id)
      .sort((a, b) => a[0] - b[0])
      .map(([p, id]) => ({ label: medal(p), names: [name(id)] }))
  } else {
    const champ = bracket.places.get(1)
    const runnerUp = bracket.places.get(2)
    const finalRound = Math.max(...bracket.eliminatedIn.values())
    const out: { label: string; names: string[] }[] = [
      { label: '🏆', names: [name(champ)] },
      { label: '🥈', names: [name(runnerUp)] },
    ]
    for (let r = finalRound - 1; r >= 0; r--) {
      const names = [...bracket.eliminatedIn.entries()]
        .filter(([id, round]) => round === r && id !== champ && id !== runnerUp)
        .map(([id]) => name(id))
      if (names.length) out.push({ label: r === finalRound - 1 ? 'Semis' : `Round ${r + 1}`, names })
    }
    rows = out
  }

  return (
    <div className="bg-gradient-to-br from-yellow-500/10 to-background-light rounded-2xl p-4 border border-yellow-500/30">
      <div className="text-sm font-semibold text-yellow-400 mb-2">Final standings</div>
      <div className="space-y-1">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-3 text-sm">
            <span className="w-12 text-center text-gray-400">{r.label}</span>
            <span className={i === 0 ? 'text-white font-bold' : 'text-gray-200'}>{r.names.join(', ')}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
