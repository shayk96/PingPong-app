import { useEffect, useState } from 'react'
import { addRoast, deleteRoast, setRoastSpeaker, type Roast, type RoastSpeaker } from '../../lib/api'
import { invalidateRoasts, loadRoasts } from '../../lib/celebrationFacts'
import { hasFired, seasonFires, toggleFire } from '../../lib/burnVotes'
import type { User } from '../../types'

const MAX_LENGTH = 140
const SPEAKERS: { value: RoastSpeaker; label: string; hint: string }[] = [
  { value: 'winner', label: '🏆 Winner', hint: 'bragging, taunting' },
  { value: 'loser', label: '😤 Loser', hint: 'excuses, revenge' },
  { value: 'any', label: '🤝 Either', hint: 'works both ways' },
]
const speakerLabel = (s: RoastSpeaker | undefined) => SPEAKERS.find(x => x.value === (s ?? 'any'))!.label
const nextSpeaker = (s: RoastSpeaker | undefined): RoastSpeaker =>
  SPEAKERS[(SPEAKERS.findIndex(x => x.value === (s ?? 'any')) + 1) % SPEAKERS.length].value

/** Leaderboard box: write burns (Hebrew or English) and spin a random one at a player */
export function BurnBook({ players, seasonNumber }: { players: User[]; seasonNumber?: number }) {
  const [roasts, setRoasts] = useState<Roast[] | null>(null)
  const [targetId, setTargetId] = useState('')
  const [shown, setShown] = useState<Roast | null>(null)
  const [draft, setDraft] = useState('')
  const [speaker, setSpeaker] = useState<RoastSpeaker>('any')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    loadRoasts().then(setRoasts, () => setRoasts([]))
  }, [])

  const target = players.find(p => p.id === targetId)

  const spin = () => {
    if (!roasts?.length) return
    const pool = roasts.length > 1 ? roasts.filter(r => r.id !== shown?.id) : roasts
    setShown(pool[Math.floor(Math.random() * pool.length)])
  }

  const save = async () => {
    const text = draft.trim()
    if (!text) return
    setSaving(true)
    setMessage(null)
    try {
      const roast = await addRoast(text, speaker)
      invalidateRoasts()
      setRoasts(prev => [roast, ...(prev ?? [])])
      setDraft('')
      setMessage({ text: 'Added to the Burn Book 🔥' })
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : 'Failed to save', error: true })
    } finally {
      setSaving(false)
    }
  }

  const cycleSpeaker = async (roast: Roast) => {
    const next = nextSpeaker(roast.speaker)
    setRoasts(prev => prev?.map(r => (r.id === roast.id ? { ...r, speaker: next } : r)) ?? null)
    try {
      await setRoastSpeaker(roast.id, next)
      invalidateRoasts()
    } catch {
      setRoasts(prev => prev?.map(r => (r.id === roast.id ? roast : r)) ?? null)
      setMessage({ text: 'Failed to update', error: true })
    }
  }

  const fire = async (roast: Roast) => {
    try {
      const updated = await toggleFire(roast.id)
      invalidateRoasts()
      setRoasts(prev => prev?.map(r => (r.id === roast.id ? updated : r)) ?? null)
      if (shown?.id === roast.id) setShown(updated)
    } catch {
      setMessage({ text: 'Failed to vote', error: true })
    }
  }
  const fireButton = (roast: Roast) => {
    const mine = hasFired(roast.id)
    const count = seasonFires(roast, seasonNumber)
    return (
      <button
        type="button"
        onClick={() => fire(roast)}
        aria-pressed={mine}
        title="Burn of the season vote"
        className={`flex-shrink-0 px-1.5 py-0.5 rounded-full border text-[11px] whitespace-nowrap transition-colors ${
          mine ? 'bg-red-500/25 border-red-500/60 text-red-100' : 'border-background-lighter text-gray-400 hover:text-white'
        }`}
      >
        🔥 {count}
      </button>
    )
  }
  const ranked = roasts ? [...roasts].sort((a, b) => seasonFires(b, seasonNumber) - seasonFires(a, seasonNumber)) : []

  const remove = async (roast: Roast) => {
    if (!window.confirm(`Delete this burn?\n\n${roast.text}`)) return
    try {
      await deleteRoast(roast.id)
      invalidateRoasts()
      setRoasts(prev => prev?.filter(r => r.id !== roast.id) ?? null)
      if (shown?.id === roast.id) setShown(null)
    } catch {
      setMessage({ text: 'Failed to delete', error: true })
    }
  }

  return (
    <section className="mt-6 mb-4">
      <h2 className="text-lg font-semibold text-white mb-3">🔥 Burn Book</h2>
      <div className="bg-background-light rounded-2xl p-4 border border-background-lighter space-y-4">
        <div>
          <div className="flex gap-2">
            <select
              value={targetId}
              onChange={e => setTargetId(e.target.value)}
              className="flex-1 min-w-0 px-2 py-2 rounded-lg bg-background border border-background-lighter text-gray-200 text-sm focus:outline-none focus:ring-1 focus:ring-accent/50"
            >
              <option value="">Burn anyone…</option>
              {[...players].sort((a, b) => a.displayName.localeCompare(b.displayName)).map(p => (
                <option key={p.id} value={p.id}>{p.displayName}</option>
              ))}
            </select>
            <button
              onClick={spin}
              disabled={!roasts?.length}
              className="flex-shrink-0 px-3 py-2 rounded-lg bg-accent text-white text-sm font-semibold hover:bg-accent/90 disabled:opacity-40 transition-colors"
            >
              🎲 Roast Roulette
            </button>
          </div>
          {shown && (
            <div
              key={shown.id + targetId}
              dir="auto"
              className="mt-3 px-4 py-3 rounded-xl bg-red-500/15 border border-red-500/40 text-red-50 text-base font-semibold text-center break-words animate-fade-in"
              style={{ unicodeBidi: 'plaintext' }}
            >
              🔥 {target && <><bdi className="text-red-300">{target.displayName}</bdi>: </>}<bdi>{shown.text}</bdi>
            </div>
          )}
          {shown && (
            <div className="mt-1.5 flex justify-center items-center gap-2 text-[11px] text-gray-500">
              Good one? {fireButton(shown)}
            </div>
          )}
          {roasts && roasts.length === 0 && (
            <p className="mt-2 text-xs text-gray-500 text-center">The Burn Book is empty. Write the first one below.</p>
          )}
        </div>

        <div>
          <textarea
            value={draft}
            onChange={e => setDraft(e.target.value.slice(0, MAX_LENGTH))}
            dir="auto"
            rows={2}
            placeholder="Write a burn… / כתבו עקיצה…"
            className="w-full px-3 py-2 rounded-lg bg-background border border-background-lighter text-white text-sm placeholder-gray-500 resize-none focus:outline-none focus:ring-1 focus:ring-accent/50"
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-gray-500">Said by:</span>
            {SPEAKERS.map(s => (
              <button
                key={s.value}
                type="button"
                onClick={() => setSpeaker(s.value)}
                title={s.hint}
                aria-pressed={speaker === s.value}
                className={`px-2 py-0.5 rounded-full text-xs border transition-colors ${
                  speaker === s.value ? 'bg-accent/20 border-accent/60 text-white' : 'border-background-lighter text-gray-400 hover:text-white'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span className="text-[11px] text-gray-500">{draft.length}/{MAX_LENGTH} · shows up in post-game animations too</span>
            <button
              onClick={save}
              disabled={saving || !draft.trim()}
              className="flex-shrink-0 px-3 py-1.5 rounded-lg bg-background border border-background-lighter text-white text-xs font-semibold hover:border-accent/50 disabled:opacity-40 transition-colors"
            >
              {saving ? 'Saving…' : 'Add burn'}
            </button>
          </div>
          {message && <p className={`mt-1 text-xs ${message.error ? 'text-error' : 'text-success'}`}>{message.text}</p>}
        </div>

        {roasts && roasts.length > 0 && (
          <div>
            <button onClick={() => setShowAll(v => !v)} className="text-xs text-gray-400 hover:text-white transition-colors">
              {showAll ? 'Hide' : 'See'} all burns ({roasts.length})
            </button>
            {showAll && (
              <ul className="mt-2 space-y-1.5 max-h-64 overflow-y-auto">
                {ranked.map(r => (
                  <li key={r.id} className="flex items-start gap-2 px-3 py-2 rounded-lg bg-background text-sm text-gray-200">
                    <span dir="auto" className="flex-1 min-w-0 break-words" style={{ unicodeBidi: 'plaintext' }}>{r.text}</span>
                    {fireButton(r)}
                    <button
                      onClick={() => cycleSpeaker(r)}
                      className="flex-shrink-0 px-1.5 py-0.5 rounded-full border border-background-lighter text-[11px] text-gray-400 hover:text-white whitespace-nowrap"
                      title="Who says it in the post-game animation (tap to change)"
                    >
                      {speakerLabel(r.speaker)}
                    </button>
                    <button onClick={() => remove(r)} className="flex-shrink-0 text-gray-500 hover:text-error" aria-label="Delete burn">✕</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
