import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { usePlayers } from '../hooks/usePlayers'
import { useMatches } from '../hooks/useMatches'
import { useSeason } from '../hooks/useSeason'
import { loadRoasts } from '../lib/celebrationFacts'
import type { Roast } from '../lib/api'
import { knownSeasonNumbers, matchSeason } from '../lib/seasons'
import { buildWrapped, MINUTES_PER_GAME, topPercent, WEEKDAYS, type LeagueWrap, type PlayerWrap } from '../lib/wrapped'
import type { Match } from '../types'

const SLIDE_MS = 6500
const HOLD_MS = 220
/** A fresh season opens on the last one until it has this many games */
const MIN_GAMES_TO_WRAP = 20
/** Circumference of the win-rate ring (r = 42) */
const RING = 264

const STYLE = `
@keyframes wr-rise { from { transform: translateY(28px); opacity: 0 } to { transform: none; opacity: 1 } }
@keyframes wr-pop { 0% { transform: scale(0.3) rotate(-8deg); opacity: 0 } 60% { transform: scale(1.12) rotate(2deg); opacity: 1 } 100% { transform: none } }
@keyframes wr-float { 0%, 100% { transform: translate(0, 0) scale(1) } 50% { transform: translate(var(--fx), var(--fy)) scale(1.15) } }
@keyframes wr-spin { to { transform: rotate(360deg) } }
@keyframes wr-bar { from { transform: scaleX(0) } to { transform: scaleX(1) } }
@keyframes wr-ring { from { stroke-dashoffset: 264 } }
@keyframes wr-drift { from { transform: translateY(105vh) rotate(0) } to { transform: translateY(-15vh) rotate(var(--rot)) } }
`

const THEMES = [
  { bg: 'from-fuchsia-600 via-purple-700 to-indigo-900', blob: ['#f0abfc', '#818cf8'] },
  { bg: 'from-emerald-500 via-teal-700 to-slate-900', blob: ['#6ee7b7', '#22d3ee'] },
  { bg: 'from-orange-500 via-rose-600 to-purple-900', blob: ['#fdba74', '#fb7185'] },
  { bg: 'from-sky-500 via-blue-700 to-indigo-950', blob: ['#7dd3fc', '#a5b4fc'] },
  { bg: 'from-lime-400 via-green-600 to-emerald-950', blob: ['#d9f99d', '#4ade80'] },
  { bg: 'from-yellow-400 via-amber-600 to-red-900', blob: ['#fde68a', '#f87171'] },
  { bg: 'from-pink-500 via-red-600 to-zinc-900', blob: ['#f9a8d4', '#fca5a5'] },
  { bg: 'from-cyan-400 via-indigo-600 to-fuchsia-900', blob: ['#67e8f9', '#e879f9'] },
]

interface Slide {
  id: string
  emojis?: string
  body: ReactNode
}

const rise = (i: number) => ({ animation: `wr-rise 0.6s ${0.15 + i * 0.25}s both` })
const pop = (i: number) => ({ animation: `wr-pop 0.7s ${0.15 + i * 0.25}s both` })
const pct = (x: number) => `${Math.round(x * 100)}%`
const hoursOf = (games: number) => Math.max(1, Math.round((games * MINUTES_PER_GAME) / 60))
const scoreOf = (m: Match) => `${Math.max(m.playerAScore, m.playerBScore)}–${Math.min(m.playerAScore, m.playerBScore)}`

function CountUp({ to, delay = 300, ms = 1400 }: { to: number; delay?: number; ms?: number }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    let raf = 0
    const start = performance.now() + delay
    const tick = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - start) / ms))
      setN(Math.round(to * (1 - (1 - p) ** 3)))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [to, delay, ms])
  return <>{n.toLocaleString()}</>
}

function Kicker({ children, i = 0 }: { children: ReactNode; i?: number }) {
  return <div className="text-sm sm:text-base font-semibold uppercase tracking-[0.2em] text-white/70" style={rise(i)}>{children}</div>
}
function Huge({ children, i = 1 }: { children: ReactNode; i?: number }) {
  return <div className="font-display font-black text-white leading-none text-6xl sm:text-7xl my-3 break-words" style={pop(i)}>{children}</div>
}
function Name({ children, i = 1 }: { children: ReactNode; i?: number }) {
  return <div className="font-display font-black text-white leading-tight text-5xl sm:text-6xl my-3 break-words" style={pop(i)}><bdi>{children}</bdi></div>
}
function Line({ children, i = 2, big }: { children: ReactNode; i?: number; big?: boolean }) {
  return <div className={`${big ? 'text-xl sm:text-2xl font-bold text-white' : 'text-base sm:text-lg text-white/85'} mt-2`} style={rise(i)}>{children}</div>
}
function Quip({ children, i = 3 }: { children: ReactNode; i?: number }) {
  return <div className="mt-6 inline-block px-4 py-2 rounded-full bg-black/25 text-sm text-white/90" style={rise(i)}>{children}</div>
}

// ============ Slides ============

function leagueSlides(w: LeagueWrap, nameOf: (id: string) => string, onShare: () => void, onReplay: () => void): Slide[] {
  const s: Slide[] = []
  const hours = hoursOf(w.matches.length)
  s.push({
    id: 'intro', emojis: '🏓🎉✨🏆',
    body: <>
      <Kicker>{w.live ? 'The story so far' : "That's a wrap"}</Kicker>
      <Huge>Season {w.seasonNumber}<br />Wrapped</Huge>
      <Line>Grab a paddle. Let's see what went down at the table.</Line>
      <Quip>Tap → next · tap ← back · hold to pause</Quip>
    </>,
  })
  s.push({
    id: 'numbers', emojis: '🏓🔢⏱️',
    body: <>
      <Kicker>This season the league played</Kicker>
      <Huge><CountUp to={w.matches.length} /></Huge>
      <Line big>games</Line>
      <Line i={3}><CountUp to={w.totalPoints} delay={900} /> points · ≈ {hours} hours at the table · {w.activeDays} days of ping pong</Line>
      <Quip i={4}>{hours >= 10 ? 'Somebody tell the boss 👀' : 'Just getting warmed up 🔥'}</Quip>
    </>,
  })
  if (w.busiestDay && w.primeHour !== null && w.primeWeekday !== null) {
    s.push({
      id: 'prime', emojis: '📅🕐🤯',
      body: <>
        <Kicker>The table was on fire on</Kicker>
        <Name>{w.busiestDay.date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</Name>
        <Line big>{w.busiestDay.games} games in a single day 🤯</Line>
        <Line i={3}>Prime time: <b>{String(w.primeHour).padStart(2, '0')}:00</b> on <b>{WEEKDAYS[w.primeWeekday]}s</b></Line>
        <Quip i={4}>"Quick game?" — famous last words</Quip>
      </>,
    })
  }
  if (w.grinder) {
    s.push({
      id: 'grinder', emojis: '⚙️🏓💦',
      body: <>
        <Kicker>⚙️ The Grinder</Kicker>
        <Name>{w.grinder.name}</Name>
        <Line big><CountUp to={w.grinder.games} /> games</Line>
        <Line i={3}>That's ≈ {hoursOf(w.grinder.games)} hours with a paddle in hand</Line>
        <Quip i={4}>Does {w.grinder.name} even have a desk? 🤔</Quip>
      </>,
    })
  }
  if (w.improved) {
    s.push({
      id: 'improved', emojis: '📈🚀⭐',
      body: <>
        <Kicker>📈 Most Improved Player</Kicker>
        <Name>{w.improved.name}</Name>
        <div className="flex items-end justify-center gap-6 mt-4" style={rise(2)}>
          <Bar label="1st half" value={w.improved.firstHalf} dim />
          <div className="text-4xl pb-10">→</div>
          <Bar label="2nd half" value={w.improved.secondHalf} />
        </div>
        <Line i={3}>Win rate jumped by <b>{pct(w.improved.secondHalf - w.improved.firstHalf)}</b> from the first half of the season to the second</Line>
        <Quip i={4}>Character development arc unlocked 🎬</Quip>
      </>,
    })
  }
  if (w.comeback && w.comeback.climb >= 10) {
    s.push({
      id: 'comeback', emojis: '🧗⛰️💪',
      body: <>
        <Kicker>🧗 Comeback Kid</Kicker>
        <Name>{w.comeback.name}</Name>
        <Huge i={2}>+<CountUp to={w.comeback.climb} /></Huge>
        <Line i={3}>ELO climbed back from their lowest point of the season</Line>
        <Quip i={4}>Rock bottom had a basement. They found the stairs.</Quip>
      </>,
    })
  }
  if (w.streaker) {
    s.push({
      id: 'streak', emojis: '🔥🔥🔥',
      body: <>
        <Kicker>🔥 Longest win streak</Kicker>
        <Name>{w.streaker.name}</Name>
        <Huge i={2}><CountUp to={w.streaker.longestWinStreak} ms={900} /> in a row</Huge>
        <Quip i={3}>Somebody call the fire department 🚒</Quip>
      </>,
    })
  }
  if (w.upset) {
    s.push({
      id: 'upset', emojis: '🗡️🐉😱',
      body: <>
        <Kicker>🗡️ Giant Slayer</Kicker>
        <Name>{nameOf(w.upset.winnerId)}</Name>
        <Line big>beat <bdi>{nameOf(w.upset.loserId)}</bdi> {scoreOf(w.upset)}</Line>
        <Huge i={3}>+{w.upset.winnerEloDelta}</Huge>
        <Line i={4}>ELO in one game — the biggest upset of the season</Line>
      </>,
    })
  }
  if (w.clutch || w.heartbreak) {
    s.push({
      id: 'deuce', emojis: '🥶💔🎾',
      body: <>
        <Kicker>10–10. Deuce. Nerves.</Kicker>
        {w.clutch && (
          <div className="mt-5 p-4 rounded-2xl bg-black/25" style={rise(1)}>
            <div className="text-white/70 text-sm">🥶 Ice in the veins</div>
            <div className="text-3xl font-black text-white"><bdi>{w.clutch.name}</bdi></div>
            <div className="text-white/85">won {w.clutch.deuceWins} of {w.clutch.deuceWins + w.clutch.deuceLosses} deuce games</div>
          </div>
        )}
        {w.heartbreak && (
          <div className="mt-3 p-4 rounded-2xl bg-black/25" style={rise(2)}>
            <div className="text-white/70 text-sm">💔 Heartbreak Kid</div>
            <div className="text-3xl font-black text-white"><bdi>{w.heartbreak.name}</bdi></div>
            <div className="text-white/85">lost {w.heartbreak.deuceLosses} games after 10–10</div>
          </div>
        )}
        {w.closest && <Line i={3}>Longest battle: <bdi>{nameOf(w.closest.winnerId)}</bdi> {scoreOf(w.closest)} <bdi>{nameOf(w.closest.loserId)}</bdi> ⚔️</Line>}
      </>,
    })
  }
  if (w.baker) {
    s.push({
      id: 'baker', emojis: '🥯🥯🥯',
      body: <>
        <Kicker>🥯 Bagel Baker</Kicker>
        <Name>{w.baker.name}</Name>
        <Huge i={2}><CountUp to={w.baker.bagels} ms={900} /></Huge>
        <Line i={3}>wins where the opponent scored 3 points or less</Line>
        <Quip i={4}>Fresh out the oven. No mercy. 🔥</Quip>
      </>,
    })
  }
  if (w.luckiest) {
    s.push({
      id: 'lucky', emojis: '🍀🎲✨',
      body: <>
        <Kicker>🍀 Lucky Charm</Kicker>
        <Name>{w.luckiest.name}</Name>
        <Huge i={2}><CountUp to={w.luckiest.lucky} ms={900} /></Huge>
        <Line i={3}>lucky points — net cords and edges, all season long</Line>
        <Quip i={4}>"I meant to do that" 😇</Quip>
      </>,
    })
  }
  if (w.rivalry) {
    const r = w.rivalry
    s.push({
      id: 'rivalry', emojis: '⚔️🤜🤛',
      body: <>
        <Kicker>⚔️ Rivalry of the Season</Kicker>
        <div className="flex items-center justify-center gap-4 mt-6">
          <div className="flex-1 text-right" style={rise(1)}>
            <div className="text-3xl font-black text-white break-words"><bdi>{nameOf(r.a)}</bdi></div>
            <div className="text-6xl font-display font-black text-white mt-2">{r.aWins}</div>
          </div>
          <div className="text-4xl" style={pop(2)}>⚡</div>
          <div className="flex-1 text-left" style={rise(1)}>
            <div className="text-3xl font-black text-white break-words"><bdi>{nameOf(r.b)}</bdi></div>
            <div className="text-6xl font-display font-black text-white mt-2">{r.bWins}</div>
          </div>
        </div>
        <Line i={3}>{r.aWins + r.bWins} games against each other — more than any other pair</Line>
        <Quip i={4}>{Math.abs(r.aWins - r.bWins) <= 1 ? 'Dead even. Settle it at the cup. 🏅' : 'One-sided love story 💘'}</Quip>
      </>,
    })
  }
  if (w.matchOfSeason) {
    const m = w.matchOfSeason.match
    const reactions = Object.entries(m.reactions ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 6)
    const comment = m.comments?.[0]
    s.push({
      id: 'motm', emojis: '💬😂❤️',
      body: <>
        <Kicker>💬 The game everyone talked about</Kicker>
        <Line big i={1}><bdi>{nameOf(m.winnerId)}</bdi> {scoreOf(m)} <bdi>{nameOf(m.loserId)}</bdi></Line>
        <div className="flex flex-wrap justify-center gap-2 mt-5">
          {reactions.map(([emoji, n], i) => (
            <span key={emoji} className="px-3 py-1.5 rounded-full bg-black/25 text-2xl" style={pop(2 + i * 0.3)}>{emoji} <span className="text-base font-bold text-white">{n}</span></span>
          ))}
        </div>
        {comment && (
          <div dir="auto" className="mt-5 mx-auto max-w-xs px-4 py-3 rounded-2xl bg-white/90 text-gray-900 text-start" style={{ ...rise(4), unicodeBidi: 'plaintext' }}>
            <b><bdi>{comment.author || 'Someone'}</bdi>:</b> <bdi>{comment.text}</bdi>
          </div>
        )}
      </>,
    })
  }
  s.push({
    id: 'burn', emojis: '🔥🗣️💀',
    body: w.burn ? <>
      <Kicker>🔥 Burn of the Season</Kicker>
      <div dir="auto" className="mt-6 text-3xl sm:text-4xl font-black text-white leading-snug break-words" style={{ ...pop(1), unicodeBidi: 'plaintext' }}>
        “<bdi>{w.burn.roast.text}</bdi>”
      </div>
      <Line big i={3}>🔥 × {w.burn.fires} votes</Line>
      <Quip i={4}>Emotional damage. 💀</Quip>
    </> : <>
      <Kicker>🔥 Burn of the Season</Kicker>
      <Huge>???</Huge>
      <Line>No burn has a 🔥 vote yet this season.</Line>
      <Quip i={3}>Vote with 🔥 in the Burn Book or right after a game</Quip>
    </>,
  })
  const cast = w.players.filter(p => p.games >= 3).sort((a, b) => b.games - a.games)
  if (cast.length) {
    s.push({
      id: 'cast', emojis: '🎭🃏✨',
      body: <>
        <Kicker>🎭 The cast of Season {w.seasonNumber}</Kicker>
        <div className="grid grid-cols-2 gap-2 mt-5 text-start">
          {cast.slice(0, 10).map((p, i) => (
            <div key={p.id} className="px-3 py-2 rounded-xl bg-black/25 min-w-0" style={rise(1 + i * 0.25)}>
              <div className="text-white font-bold truncate"><span className="mr-1">{p.archetype.emoji}</span><bdi>{p.name}</bdi></div>
              <div className="text-xs text-white/75 truncate">{p.archetype.title}</div>
            </div>
          ))}
        </div>
        <Quip i={4}>Open your own Wrapped to see why 👀</Quip>
      </>,
    })
  }
  if (w.podium.length) {
    const [first, second, third] = w.podium
    s.push({
      id: 'podium', emojis: '🏆🥈🥉',
      body: <>
        <Kicker>{w.live ? 'The podium — so far' : 'The final podium'}</Kicker>
        <div className="grid grid-cols-3 gap-2 items-end mt-8">
          {[second, first, third].map((p, slot) => p ? (
            <div key={p.id} className="flex flex-col items-center min-w-0" style={rise(slot === 1 ? 3 : slot === 0 ? 2 : 1)}>
              <div className="text-4xl">{slot === 1 ? '🏆' : slot === 0 ? '🥈' : '🥉'}</div>
              <div className="text-white font-black text-lg truncate max-w-full"><bdi>{p.name}</bdi></div>
              <div className="text-white/80 text-sm">{p.elo}</div>
              <div className={`w-full rounded-t-xl bg-white/25 mt-1 ${slot === 1 ? 'h-32' : slot === 0 ? 'h-24' : 'h-16'}`} />
            </div>
          ) : <div key={slot} />)}
        </div>
        {w.live && <Quip i={4}>Still time to change it 😤</Quip>}
      </>,
    })
  }
  s.push({
    id: 'outro', emojis: '🏓💜🎉',
    body: <>
      <Kicker>Season {w.seasonNumber} in one card</Kicker>
      <div className="mt-5 mx-auto max-w-sm rounded-3xl bg-black/30 p-5 text-start space-y-2" style={pop(1)}>
        <SummaryRow label="Games" value={w.matches.length} />
        <SummaryRow label="Points" value={w.totalPoints} />
        {w.podium[0] && <SummaryRow label={w.live ? 'Leader' : 'Champion'} value={`🏆 ${w.podium[0].name}`} />}
        {w.improved && <SummaryRow label="Most improved" value={`📈 ${w.improved.name}`} />}
        {w.grinder && <SummaryRow label="Grinder" value={`⚙️ ${w.grinder.name}`} />}
        {w.rivalry && <SummaryRow label="Rivalry" value={`${nameOf(w.rivalry.a)} vs ${nameOf(w.rivalry.b)}`} />}
      </div>
      <Actions onShare={onShare} onReplay={onReplay} />
    </>,
  })
  return s
}

function playerSlides(w: LeagueWrap, p: PlayerWrap, nameOf: (id: string) => string, onShare: () => void, onReplay: () => void): Slide[] {
  const s: Slide[] = []
  const victim = [...p.h2h].filter(h => h.wins > 0).sort((a, b) => b.wins - a.wins || a.losses - b.losses)[0]
  const nemesis = [...p.h2h].filter(h => h.losses > 0).sort((a, b) => b.losses - a.losses || a.wins - b.wins)[0]
  const activeTop = topPercent(p.games, w.players.map(x => x.games))
  const winRate = p.games ? p.wins / p.games : 0

  s.push({
    id: 'intro', emojis: '🏓✨🎁',
    body: <>
      <Kicker>Season {w.seasonNumber} Wrapped</Kicker>
      <Name>{p.name}</Name>
      <Line>{w.live ? "Here's your season so far." : 'This was your season.'} Ready?</Line>
      <Quip i={3}>Tap → next · hold to pause</Quip>
    </>,
  })
  s.push({
    id: 'games', emojis: '🏓⏱️📊',
    body: <>
      <Kicker>You played</Kicker>
      <Huge><CountUp to={p.games} /></Huge>
      <Line big>games</Line>
      <Line i={3}>≈ {hoursOf(p.games)} hours at the table · top {activeTop}% most active</Line>
      <Quip i={4}>{activeTop <= 20 ? 'Certified table regular 🪑' : activeTop <= 50 ? 'Solid attendance 👍' : 'Quality over quantity 💅'}</Quip>
    </>,
  })
  s.push({
    id: 'record', emojis: '✅❌🎯',
    body: <>
      <Kicker>Your record</Kicker>
      <div className="relative mx-auto mt-6 w-44 h-44" style={pop(1)}>
        <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90">
          <circle cx="50" cy="50" r="42" fill="rgba(0,0,0,0.2)" stroke="rgba(0,0,0,0.25)" strokeWidth="9" />
          <circle
            cx="50" cy="50" r="42" fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round"
            strokeDasharray={RING} strokeDashoffset={RING * (1 - winRate)}
            style={{ animation: 'wr-ring 1.4s 0.5s cubic-bezier(.2,.8,.2,1) both' }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <div className="text-4xl font-black text-white">{pct(winRate)}</div>
          <div className="text-xs text-white/75">win rate</div>
        </div>
      </div>
      <Line big i={2}>{p.wins} W · {p.losses} L</Line>
      <Line i={3}>{p.pointsFor} points scored, {p.pointsAgainst} conceded</Line>
    </>,
  })
  if (victim) {
    const rec = victim
    s.push({
      id: 'victim', emojis: '😈🎯🏓',
      body: <>
        <Kicker>😈 Your favorite customer</Kicker>
        <Name>{nameOf(rec.opponentId)}</Name>
        <Line big>You beat them {rec.wins} time{rec.wins === 1 ? '' : 's'}</Line>
        <Line i={3}>Head to head: {rec.wins}–{rec.losses}</Line>
        <Quip i={4}>Send them a thank-you card 💌</Quip>
      </>,
    })
  }
  if (nemesis) {
    s.push({
      id: 'nemesis', emojis: '👹⚡😤',
      body: <>
        <Kicker>👹 Your nemesis</Kicker>
        <Name>{nameOf(nemesis.opponentId)}</Name>
        <Line big>beat you {nemesis.losses} time{nemesis.losses === 1 ? '' : 's'}</Line>
        <Line i={3}>Head to head: {nemesis.wins}–{nemesis.losses}</Line>
        <Quip i={4}>{nemesis.wins >= nemesis.losses ? 'But you gave as good as you got 💪' : 'Revenge arc: next season 🎬'}</Quip>
      </>,
    })
  }
  if (p.bestWin) {
    const m = p.bestWin
    s.push({
      id: 'best', emojis: '🏆🗡️✨',
      body: <>
        <Kicker>🏆 Your best win</Kicker>
        <Line big i={1}>vs <bdi>{nameOf(m.loserId)}</bdi></Line>
        <Huge i={2}>{scoreOf(m)}</Huge>
        <Line i={3}>+{m.winnerEloDelta} ELO — your biggest single-game gain</Line>
        <Quip i={4}>{m.createdAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })} — never forget</Quip>
      </>,
    })
  }
  s.push({
    id: 'streaks', emojis: '🔥🥶🎢',
    body: <>
      <Kicker>Hot & cold</Kicker>
      <div className="grid grid-cols-2 gap-3 mt-6">
        <div className="p-4 rounded-2xl bg-black/25" style={rise(1)}>
          <div className="text-4xl">🔥</div>
          <div className="text-5xl font-black text-white"><CountUp to={p.longestWinStreak} ms={800} /></div>
          <div className="text-white/80 text-sm">wins in a row</div>
        </div>
        <div className="p-4 rounded-2xl bg-black/25" style={rise(2)}>
          <div className="text-4xl">🥶</div>
          <div className="text-5xl font-black text-white"><CountUp to={p.longestLossStreak} ms={800} /></div>
          <div className="text-white/80 text-sm">losses in a row</div>
        </div>
      </div>
      <Line i={3}>Deuce games: {p.deuceWins}–{p.deuceLosses} · 🍀 {p.lucky} lucky points · 🥯 {p.bagels} bagels</Line>
    </>,
  })
  s.push({
    id: 'persona', emojis: `${p.archetype.emoji}${p.archetype.emoji}✨`,
    body: <>
      <Kicker>Your ping-pong personality</Kicker>
      <div className="text-8xl my-4" style={{ animation: 'wr-pop 0.8s 0.3s both, wr-spin 1s 0.3s ease-out' }}>{p.archetype.emoji}</div>
      <Name i={2}>{p.archetype.title}</Name>
      <Line i={3}>{p.archetype.line}</Line>
    </>,
  })
  s.push({
    id: 'outro', emojis: '🏓💜🎉',
    body: <>
      <Kicker>{p.name} · Season {w.seasonNumber}</Kicker>
      <div className="mt-5 mx-auto max-w-sm rounded-3xl bg-black/30 p-5 text-start space-y-2" style={pop(1)}>
        <SummaryRow label="Rank" value={p.rank ? `#${p.rank}${w.live ? ' (so far)' : ''}` : 'Provisional'} />
        {p.elo !== null && <SummaryRow label="ELO" value={p.elo} />}
        <SummaryRow label="Record" value={`${p.wins}W ${p.losses}L (${pct(winRate)})`} />
        <SummaryRow label="Personality" value={`${p.archetype.emoji} ${p.archetype.title}`} />
        {victim && <SummaryRow label="Favorite customer" value={nameOf(victim.opponentId)} />}
        {nemesis && <SummaryRow label="Nemesis" value={nameOf(nemesis.opponentId)} />}
      </div>
      <Actions onShare={onShare} onReplay={onReplay} />
    </>,
  })
  return s
}

function Bar({ label, value, dim }: { label: string; value: number; dim?: boolean }) {
  return (
    <div className="flex flex-col items-center">
      <div className="text-2xl font-black text-white mb-1">{pct(value)}</div>
      <div className="w-16 h-32 rounded-xl bg-black/25 flex items-end overflow-hidden">
        <div
          className={`w-full rounded-xl ${dim ? 'bg-white/40' : 'bg-white'}`}
          style={{ height: `${Math.max(4, value * 100)}%`, transformOrigin: 'bottom', animation: 'wr-pop 0.9s 0.6s both' }}
        />
      </div>
      <div className="text-xs text-white/75 mt-1">{label}</div>
    </div>
  )
}

function SummaryRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-xs uppercase tracking-wider text-white/60 shrink-0">{label}</span>
      <span className="text-white font-bold truncate text-end"><bdi>{value}</bdi></span>
    </div>
  )
}

function Actions({ onShare, onReplay }: { onShare: () => void; onReplay: () => void }) {
  const stop = (e: React.PointerEvent) => e.stopPropagation()
  return (
    <div className="mt-6 flex justify-center gap-3" style={rise(3)} onPointerDown={stop} onPointerUp={stop}>
      <button onClick={onShare} className="px-5 py-2.5 rounded-full bg-white text-gray-900 font-bold text-sm active:scale-95 transition-transform">📤 Share</button>
      <button onClick={onReplay} className="px-5 py-2.5 rounded-full bg-black/30 text-white font-bold text-sm active:scale-95 transition-transform">↺ Replay</button>
    </div>
  )
}

// ============ Story player ============

function Story({ slides, onClose }: { slides: Slide[]; onClose: () => void }) {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const downAt = useRef(0)
  const holdTimer = useRef<number>()
  const last = index === slides.length - 1
  const theme = THEMES[index % THEMES.length]

  const go = (d: number) => setIndex(i => Math.min(slides.length - 1, Math.max(0, i + d)))

  useEffect(() => {
    if (paused || last) return
    const t = window.setTimeout(() => go(1), SLIDE_MS)
    return () => window.clearTimeout(t)
  }, [index, paused, last])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === ' ') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [onClose])

  const onDown = () => {
    downAt.current = Date.now()
    holdTimer.current = window.setTimeout(() => setPaused(true), HOLD_MS)
  }
  const onUp = (e: React.PointerEvent) => {
    window.clearTimeout(holdTimer.current)
    const held = Date.now() - downAt.current >= HOLD_MS
    setPaused(false)
    if (held) return
    go(e.clientX < window.innerWidth / 3 ? -1 : 1)
  }

  const slide = slides[index]
  const emojis = useMemo(() => [...(slide.emojis ?? '')].filter(ch => ch.trim()), [slide.emojis])

  return (
    <div
      className={`fixed inset-0 z-[70] bg-gradient-to-br ${theme.bg} transition-colors duration-700 overflow-hidden select-none touch-manipulation`}
      onPointerDown={onDown}
      onPointerUp={onUp}
      onPointerCancel={() => { window.clearTimeout(holdTimer.current); setPaused(false) }}
      onContextMenu={e => e.preventDefault()}
    >
      <style>{STYLE}</style>
      {/* Drifting blobs and emojis behind the text */}
      <div className="absolute -top-24 -left-24 w-80 h-80 rounded-full blur-3xl opacity-50" style={{ background: theme.blob[0], ['--fx' as string]: '60px', ['--fy' as string]: '80px', animation: 'wr-float 9s ease-in-out infinite' }} />
      <div className="absolute -bottom-24 -right-24 w-96 h-96 rounded-full blur-3xl opacity-40" style={{ background: theme.blob[1], ['--fx' as string]: '-70px', ['--fy' as string]: '-60px', animation: 'wr-float 11s ease-in-out infinite' }} />
      <div key={`e-${index}`} className="absolute inset-0 pointer-events-none">
        {Array.from({ length: 10 }, (_, i) => (
          <span
            key={i}
            className="absolute text-3xl opacity-30"
            style={{
              left: `${(i * 37) % 100}%`,
              ['--rot' as string]: `${i % 2 ? 200 : -200}deg`,
              animation: `wr-drift ${7 + (i % 4)}s ${i * 0.6}s linear infinite both`,
            }}
          >
            {emojis[i % Math.max(1, emojis.length)] ?? '🏓'}
          </span>
        ))}
      </div>

      {/* Progress */}
      <div className="absolute top-0 inset-x-0 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] flex gap-1 z-10">
        {slides.map((s, i) => (
          <div key={s.id} className="flex-1 h-1 rounded-full bg-white/30 overflow-hidden">
            <div
              key={i === index ? `run-${index}` : 'static'}
              className="h-full bg-white origin-left"
              style={
                i < index ? {} : i > index ? { transform: 'scaleX(0)' }
                  : last ? {} : { animation: `wr-bar ${SLIDE_MS}ms linear both`, animationPlayState: paused ? 'paused' : 'running' }
              }
            />
          </div>
        ))}
      </div>
      <button
        onPointerDown={e => e.stopPropagation()}
        onPointerUp={e => e.stopPropagation()}
        onClick={onClose}
        className="absolute right-3 top-[max(1.5rem,calc(env(safe-area-inset-top)+0.75rem))] z-10 w-9 h-9 rounded-full bg-black/30 text-white text-lg"
        aria-label="Close"
      >
        ✕
      </button>

      <div key={slide.id} className="relative h-full flex flex-col justify-center items-center text-center px-6 max-w-lg mx-auto">
        <div className="w-full">{slide.body}</div>
      </div>
      {paused && <div className="absolute bottom-8 inset-x-0 text-center text-white/70 text-xs">⏸ paused</div>}
    </div>
  )
}

// ============ Page ============

export default function Wrapped() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { players, loading: playersLoading } = usePlayers()
  const { matches, loading: matchesLoading } = useMatches()
  const { currentSeason, pastSeasons, loading: seasonLoading } = useSeason()
  const [roasts, setRoasts] = useState<Roast[]>([])
  const [playing, setPlaying] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    loadRoasts().then(setRoasts, () => setRoasts([]))
  }, [])

  const seasons = useMemo(() => {
    const list = knownSeasonNumbers(currentSeason ? [currentSeason, ...pastSeasons] : pastSeasons, matches)
    return list.reverse()
  }, [currentSeason, pastSeasons, matches])
  const defaultSeason = useMemo(() => {
    const count = new Map<number, number>()
    for (const m of matches) count.set(matchSeason(m), (count.get(matchSeason(m)) ?? 0) + 1)
    return seasons.find(n => (count.get(n) ?? 0) >= MIN_GAMES_TO_WRAP) ?? seasons.find(n => count.has(n)) ?? seasons[0]
  }, [seasons, matches])
  const seasonNumber = Number(params.get('season')) || defaultSeason

  const wrap = useMemo(
    () => (seasonNumber ? buildWrapped(seasonNumber, matches, players, currentSeason ? [currentSeason, ...pastSeasons] : pastSeasons, roasts) : null),
    [seasonNumber, matches, players, currentSeason, pastSeasons, roasts],
  )
  const nameOf = useMemo(() => {
    const map = new Map<string, string>(wrap?.players.map(p => [p.id, p.name]) ?? [])
    for (const p of players) map.set(p.id, p.displayName)
    return (id: string) => map.get(id) ?? '?'
  }, [wrap, players])

  const shareText = (who: string | null) => {
    if (!wrap) return ''
    const url = `${window.location.origin}/wrapped?season=${wrap.seasonNumber}`
    const p = who && who !== 'league' ? wrap.players.find(x => x.id === who) : null
    if (p) {
      return `🏓 My Season ${wrap.seasonNumber} Wrapped — ${p.name}\n${p.games} games · ${p.wins}W ${p.losses}L\n${p.archetype.emoji} ${p.archetype.title}\nLongest streak: ${p.longestWinStreak} 🔥\n${url}`
    }
    const lines = [`🏓 Season ${wrap.seasonNumber} Wrapped`, `${wrap.matches.length} games · ${wrap.totalPoints} points`]
    if (wrap.podium[0]) lines.push(`🏆 ${wrap.podium[0].name}`)
    if (wrap.improved) lines.push(`📈 Most improved: ${wrap.improved.name}`)
    if (wrap.burn) lines.push(`🔥 Burn of the season: "${wrap.burn.roast.text}"`)
    lines.push(url)
    return lines.join('\n')
  }
  const share = async () => {
    const text = shareText(playing)
    try {
      if (navigator.share) await navigator.share({ text })
      else {
        await navigator.clipboard.writeText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }
    } catch {
      // share sheet dismissed
    }
  }
  const replay = () => setRound(r => r + 1)

  const slides = useMemo(() => {
    if (!wrap || !playing) return []
    if (playing === 'league') return leagueSlides(wrap, nameOf, share, replay)
    const p = wrap.players.find(x => x.id === playing)
    return p ? playerSlides(wrap, p, nameOf, share, replay) : []
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wrap, playing, nameOf])

  const loading = playersLoading || matchesLoading || seasonLoading
  const cast = wrap ? [...wrap.players].sort((a, b) => b.games - a.games) : []

  return (
    <div className="max-w-lg mx-auto px-4 py-6 animate-fade-in">
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-1 text-sm text-gray-400 hover:text-white transition-colors mb-4"
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
        Back
      </button>

      <h1 className="text-2xl font-display font-bold text-white mb-1">🎁 Season Wrapped</h1>
      <p className="text-sm text-gray-400 mb-4">The season's story — for the whole league, or just you.</p>

      {seasons.length > 1 && (
        <div className="flex flex-wrap gap-1.5 mb-4">
          {seasons.map(n => (
            <button
              key={n}
              onClick={() => setParams({ season: String(n) }, { replace: true })}
              className={`px-3 py-1.5 text-xs font-medium rounded-full border transition-colors ${
                n === seasonNumber ? 'bg-accent text-white border-accent' : 'bg-background-light text-gray-400 border-background-lighter hover:text-white'
              }`}
            >
              Season {n}{n === currentSeason?.seasonNumber ? ' (live)' : ''}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="text-center py-16 text-gray-400 text-sm">Wrapping the season…</div>
      ) : !wrap || wrap.matches.length === 0 ? (
        <div className="text-center py-16 text-gray-400">
          <div className="text-4xl mb-3">🎁</div>
          <p className="text-sm">No games this season yet — nothing to wrap.</p>
        </div>
      ) : (
        <>
          <button
            onClick={() => setPlaying('league')}
            className="relative w-full overflow-hidden rounded-3xl p-6 text-left bg-gradient-to-br from-fuchsia-600 via-purple-700 to-indigo-900 shadow-xl shadow-purple-900/40 active:scale-[0.98] transition-transform"
          >
            <div className="absolute -right-6 -top-6 text-8xl opacity-30 rotate-12">🏓</div>
            <div className="text-xs font-semibold uppercase tracking-[0.2em] text-white/70">{wrap.live ? 'The story so far' : "That's a wrap"}</div>
            <div className="text-3xl font-display font-black text-white mt-1">Season {wrap.seasonNumber} Wrapped</div>
            <div className="text-sm text-white/80 mt-2">{wrap.matches.length} games · most improved · best burn · rivalries & more</div>
            <div className="mt-4 inline-block px-4 py-2 rounded-full bg-white text-gray-900 font-bold text-sm">▶ Play</div>
          </button>

          <h2 className="text-sm font-medium text-gray-400 mt-6 mb-2">Your Wrapped — pick a player</h2>
          <div className="grid grid-cols-2 gap-2">
            {cast.map(p => (
              <button
                key={p.id}
                onClick={() => setPlaying(p.id)}
                className="flex items-center gap-2 p-3 rounded-xl bg-background-light border border-background-lighter hover:border-accent/60 text-left active:scale-[0.98] transition-all min-w-0"
              >
                <span className="text-2xl shrink-0">{p.archetype.emoji}</span>
                <span className="min-w-0">
                  <span className="block text-white font-semibold truncate"><bdi>{p.name}</bdi></span>
                  <span className="block text-[11px] text-gray-400 truncate">{p.games} games</span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      {playing && slides.length > 0 && createPortal(<Story key={`${playing}-${round}`} slides={slides} onClose={() => setPlaying(null)} />, document.body)}
      {copied && createPortal(
        <div className="fixed bottom-10 inset-x-0 z-[80] text-center">
          <span className="px-4 py-2 rounded-full bg-white text-gray-900 text-sm font-semibold shadow-lg">Copied — paste it in the group 📋</span>
        </div>,
        document.body,
      )}
    </div>
  )
}
