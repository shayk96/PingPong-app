import { useEffect, useState } from 'react'
import { addMatchComment, deleteMatchComment, reactToMatch } from '../../lib/api'
import type { Match, MatchComment } from '../../types'

// Keep in step with MATCH_REACTIONS in server/index.js
const REACTIONS = ['❤️', '🔥', '😂', '🤣', '😮', '🤯', '👏', '💪', '🙏', '😍', '😭', '😡', '🥶', '💀', '🤡', '🐐', '👑', '🏓', '🥯', '👀']
const MAX_COMMENT_LENGTH = 140
const NAME_KEY = 'pingpong:comment-name'
const reactedKey = (matchId: string) => `pingpong:reacted:${matchId}`

function loadReacted(matchId: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(reactedKey(matchId)) || '[]'))
  } catch {
    return new Set()
  }
}

const RTL_CHAR = /[\u0590-\u05FF\u0600-\u06FF]/
/** A comment reads from the side its name is written in ("יובל: …" starts on the right) */
const commentDir = (c: MatchComment): 'rtl' | 'ltr' => (RTL_CHAR.test(c.author || c.text) ? 'rtl' : 'ltr')

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

/** Emoji reactions and comments under a match; each device remembers which emojis it gave */
export function MatchSocial({ match }: { match: Match }) {
  const [reactions, setReactions] = useState<Record<string, number>>(match.reactions ?? {})
  const [comments, setComments] = useState<MatchComment[]>(match.comments ?? [])
  const [mine, setMine] = useState(() => loadReacted(match.id))
  const [picker, setPicker] = useState(false)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) || '')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => setReactions(match.reactions ?? {}), [match.reactions])
  useEffect(() => setComments(match.comments ?? []), [match.comments])

  const toggle = async (emoji: string) => {
    setPicker(false)
    const had = mine.has(emoji)
    const delta = had ? -1 : 1
    const nextMine = new Set(mine)
    if (had) nextMine.delete(emoji)
    else nextMine.add(emoji)
    setMine(nextMine)
    localStorage.setItem(reactedKey(match.id), JSON.stringify([...nextMine]))
    setReactions(r => {
      const n = (r[emoji] ?? 0) + delta
      const next = { ...r }
      if (n > 0) next[emoji] = n
      else delete next[emoji]
      return next
    })
    try {
      setReactions(await reactToMatch(match.id, emoji, delta))
    } catch {
      setMine(mine)
      localStorage.setItem(reactedKey(match.id), JSON.stringify([...mine]))
      setReactions(match.reactions ?? {})
    }
  }

  const send = async () => {
    const text = draft.trim()
    if (!text || sending) return
    setSending(true)
    setError('')
    try {
      localStorage.setItem(NAME_KEY, name.trim())
      setComments(await addMatchComment(match.id, text, name.trim()))
      setDraft('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to add comment')
    } finally {
      setSending(false)
    }
  }

  const remove = async (c: MatchComment) => {
    if (!confirm('Delete this comment?')) return
    try {
      setComments(await deleteMatchComment(match.id, c.id))
    } catch {
      setError('Failed to delete comment')
    }
  }

  const given = REACTIONS.filter(e => reactions[e] > 0)

  return (
    <div className="mt-2.5 pt-2 border-t border-background-lighter/60" onClick={e => e.stopPropagation()}>
      <div className="relative flex flex-wrap items-center gap-1.5">
        {given.map(e => (
          <button
            key={e}
            type="button"
            onClick={() => toggle(e)}
            className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-sm border transition-colors active:scale-95 ${
              mine.has(e) ? 'bg-accent/20 border-accent/60 text-white' : 'bg-background border-background-lighter text-gray-300 hover:border-gray-500'
            }`}
            aria-pressed={mine.has(e)}
          >
            <span>{e}</span>
            <span className="text-xs font-semibold">{reactions[e]}</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => setPicker(p => !p)}
          className="px-2 py-0.5 rounded-full text-sm border border-dashed border-background-lighter text-gray-400 hover:text-white hover:border-gray-500"
          aria-label="Add reaction"
          aria-expanded={picker}
        >
          🙂+
        </button>
        {picker && (
          <div className="absolute z-20 bottom-full mb-1.5 left-0 right-0 flex flex-wrap justify-center gap-0.5 p-1.5 rounded-2xl bg-background border border-background-lighter shadow-xl">
            {REACTIONS.map(e => (
              <button
                key={e}
                type="button"
                onClick={() => toggle(e)}
                className={`w-9 h-9 flex items-center justify-center rounded-xl text-xl transition-transform hover:scale-125 active:scale-95 ${mine.has(e) ? 'bg-accent/20' : ''}`}
              >
                {e}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={() => setOpen(o => !o)}
          className={`ml-auto px-2 py-0.5 rounded-full text-sm transition-colors ${open ? 'text-white bg-background-lighter' : 'text-gray-400 hover:text-white'}`}
          aria-expanded={open}
        >
          💬 {comments.length > 0 ? comments.length : 'Comment'}
        </button>
      </div>

      {!open && comments.length > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          dir={commentDir(comments[comments.length - 1])}
          className="mt-1.5 w-full flex items-baseline gap-1 text-xs text-gray-400 min-w-0"
        >
          {comments[comments.length - 1].author && (
            <span className="shrink-0 font-semibold text-gray-300 max-w-[40%] truncate">{comments[comments.length - 1].author}:</span>
          )}
          <span className="min-w-0 flex-1 truncate text-start"><bdi>{comments[comments.length - 1].text}</bdi></span>
        </button>
      )}

      {open && (
        <div className="mt-2 space-y-1.5">
          {comments.map(c => (
            <div key={c.id} className="group flex items-start gap-2 rounded-lg bg-background/60 px-2.5 py-1.5">
              <div className="min-w-0 flex-1 flex items-baseline gap-1 text-sm" dir={commentDir(c)}>
                {c.author && <span className="shrink-0 max-w-[40%] font-semibold text-accent break-words">{c.author}:</span>}
                <span className="min-w-0 flex-1 text-gray-200 break-words text-start"><bdi>{c.text}</bdi></span>
              </div>
              <span className="shrink-0 text-[10px] text-gray-500 mt-0.5">{timeAgo(c.createdAt)}</span>
              <button type="button" onClick={() => remove(c)} className="shrink-0 text-xs text-gray-600 hover:text-error" aria-label="Delete comment">✕</button>
            </div>
          ))}
          <div className="flex gap-1.5">
            <input
              value={name}
              onChange={e => setName(e.target.value.slice(0, 20))}
              placeholder="Name"
              dir="auto"
              className="w-20 shrink-0 px-2 py-1.5 rounded-lg bg-background border border-background-lighter text-white text-sm placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-accent/50"
            />
            <input
              value={draft}
              onChange={e => setDraft(e.target.value.slice(0, MAX_COMMENT_LENGTH))}
              onKeyDown={e => e.key === 'Enter' && send()}
              placeholder="Say something… / כתבו משהו…"
              dir="auto"
              className="min-w-0 flex-1 px-2 py-1.5 rounded-lg bg-background border border-background-lighter text-white text-sm placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-accent/50"
            />
            <button
              type="button"
              onClick={send}
              disabled={!draft.trim() || sending}
              className="shrink-0 px-3 py-1.5 rounded-lg bg-accent text-white text-sm font-semibold disabled:opacity-40"
            >
              Send
            </button>
          </div>
          {error && <p className="text-xs text-error">{error}</p>}
        </div>
      )}
    </div>
  )
}
