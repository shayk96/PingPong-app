import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { MATCH_SAVED_EVENT, type MatchCelebration } from '../../lib/api'
import { buildFacts, invalidateRoasts, primeFacts, type Fact } from '../../lib/celebrationFacts'
import { hasFired, toggleFire } from '../../lib/burnVotes'

const LAST_VARIANT_KEY = 'pingpong:last-celebration'
const VARIANTS = ['confetti', 'fireworks', 'rocket', 'lightning', 'rain', 'disco', 'neon'] as const
type Variant = (typeof VARIANTS)[number]

const VIEW_W = typeof window === 'undefined' ? 400 : window.innerWidth
const PALETTE = ['#f97316', '#facc15', '#22c55e', '#3b82f6', '#a855f7', '#ec4899', '#ffffff', '#14b8a6']
const rand = (a: number, b: number) => a + Math.random() * (b - a)
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)]

function nextVariant(): Variant {
  const last = localStorage.getItem(LAST_VARIANT_KEY)
  const v = pick(VARIANTS.filter(x => x !== last))
  localStorage.setItem(LAST_VARIANT_KEY, v)
  return v
}

const LAST_TITLE_KEY = 'pingpong:last-celebration-title'

/** Headline words by kind of game; numbers and stats belong in the stats list */
const TITLES = {
  bagel: ['BAGEL! 🥯', 'FLAWLESS!', 'DONUT! 🍩', 'PERFECT GAME!', 'TOTAL ECLIPSE! 🌑'],
  upset: ['GIANT SLAYER!', 'PLOT TWIST!', 'SHOCKER! 😱', 'DAVID BEATS GOLIATH!', 'NOBODY SAW THAT!'],
  buster: ['PARTY POOPER! 🎈', 'NOT TODAY!', 'STREAK BUSTER!', 'BACK TO EARTH!'],
  streak: ['UNSTOPPABLE!', 'BEAST MODE!', 'ON FIRE! 🔥', 'CAN’T STOP!', 'HEATING UP!', 'MACHINE! 🤖'],
  clutch: ['ICE COLD! 🧊', 'NERVES OF STEEL!', 'PHOTO FINISH!', 'CLUTCH!', 'HEART ATTACK! 💓'],
  crush: ['SMASH!', 'KABOOM! 💥', 'DEMOLISHED!', 'WRECKED!', 'OBLITERATED!', 'SPICY! 🌶️'],
  normal: ['SMASH!', 'WHAM!', 'BOOM!', 'CHEF’S KISS! 👌', 'NICE ONE!', 'POW!', 'BANG! 💥'],
} as const

const TAGLINES = {
  bagel: ['Not a single point. Ouch.', 'Someone bring a tissue', 'That was a donation'],
  upset: ['The underdog bites back', 'Rankings are just numbers', 'Did that really happen?'],
  buster: ['The party is over', 'All good things come to an end', 'Somebody had to do it'],
  streak: ['Somebody stop this person', 'Is anyone able to beat them?', 'The table is shaking'],
  clutch: ['Won it when it mattered', 'Pure nerves', 'Too close to watch'],
  crush: ['Someone call an ambulance 🚑', 'That was personal', 'No mercy today'],
  normal: ['Job done', 'Another one in the bag', 'Clean work', 'Too easy'],
} as const

type Kind = keyof typeof TITLES
const KIND_ORDER: Kind[] = ['bagel', 'upset', 'buster', 'streak', 'clutch', 'crush', 'normal']

function kindOf(c: MatchCelebration): Kind {
  const margin = c.winnerScore - c.loserScore
  return c.loserScore === 0 ? 'bagel'
    : c.upset && c.ratingGap >= 50 ? 'upset'
    : c.brokenStreak >= 3 ? 'buster'
    : c.winStreak >= 3 ? 'streak'
    : c.loserScore >= 10 ? 'clutch'
    : margin >= 7 ? 'crush'
    : 'normal'
}

/** Several games saved together get the headline of the most dramatic one */
function headlineFor(games: MatchCelebration[]): { title: string; tagline: string } {
  const kind = KIND_ORDER[Math.min(...games.map(g => KIND_ORDER.indexOf(kindOf(g))))]
  const last = localStorage.getItem(LAST_TITLE_KEY)
  const options = TITLES[kind].filter(t => t !== last)
  const title = pick(options.length ? options : TITLES[kind])
  localStorage.setItem(LAST_TITLE_KEY, title)
  return { title, tagline: pick(TAGLINES[kind]) }
}

const CSS = `
@keyframes cel-in { from { opacity: 0 } to { opacity: 1 } }
@keyframes cel-fade { 0% { opacity: 0 } 8% { opacity: 1 } 88% { opacity: 1 } 100% { opacity: 0 } }
@keyframes cel-zoom { 0% { transform: scale(0.2); opacity: 0 } 55% { transform: scale(1.15); opacity: 1 } 70% { transform: scale(0.95) } 100% { transform: scale(1) } }
@keyframes cel-slam { 0% { transform: translateY(-120vh) rotate(-8deg) } 60% { transform: translateY(0) rotate(3deg) } 75% { transform: translateY(-14px) rotate(-1deg) } 100% { transform: translateY(0) rotate(0) } }
@keyframes cel-flicker { 0%, 18%, 22%, 26%, 54%, 58% { opacity: 0.15 } 20%, 24%, 55%, 60%, 100% { opacity: 1 } }
@keyframes cel-bounce { 0% { transform: translateY(40px) scale(0.8); opacity: 0 } 40% { transform: translateY(-20px) scale(1.05); opacity: 1 } 60% { transform: translateY(6px) } 80% { transform: translateY(-4px) } 100% { transform: translateY(0) } }
@keyframes cel-shake { 0%, 100% { transform: translate(0, 0) } 20% { transform: translate(-8px, 4px) } 40% { transform: translate(7px, -5px) } 60% { transform: translate(-5px, -3px) } 80% { transform: translate(4px, 5px) } }
@keyframes cel-rise { from { transform: translateY(18px); opacity: 0 } to { transform: translateY(0); opacity: 1 } }
@keyframes cel-fall { from { transform: translate(0, -15vh) rotate(0) } to { transform: translate(var(--sway), 115vh) rotate(var(--rot)) } }
@keyframes cel-burst { 0% { transform: translate(0, 0) scale(1); opacity: 1 } 100% { transform: translate(var(--dx), var(--dy)) scale(0.3); opacity: 0 } }
@keyframes cel-rocket { 0% { transform: translate(-15vw, 110vh) rotate(0) } 100% { transform: translate(115vw, -30vh) rotate(0) } }
@keyframes cel-flash { 0%, 100% { opacity: 0 } 6% { opacity: 0.9 } 10% { opacity: 0 } 16% { opacity: 0.7 } 22% { opacity: 0 } }
@keyframes cel-draw { from { stroke-dashoffset: 1200 } to { stroke-dashoffset: 0 } }
@keyframes cel-spin { to { transform: rotate(360deg) } }
@keyframes cel-swing { 0% { transform: translate(-50%, -60vh) } 35% { transform: translate(-50%, 0) rotate(12deg) } 55% { transform: translate(-50%, 0) rotate(-10deg) } 75% { transform: translate(-50%, 0) rotate(6deg) } 100% { transform: translate(-50%, 0) rotate(0) } }
`

function Confetti() {
  const bits = useMemo(() => Array.from({ length: 110 }, () => ({
    left: rand(0, 100), w: rand(6, 11), h: rand(10, 18), color: pick(PALETTE), delay: rand(0, 0.9), dur: rand(2.2, 3.4),
    sway: `${rand(-20, 20)}vw`, rot: `${rand(-900, 900)}deg`, round: Math.random() < 0.3,
  })), [])
  return (
    <>
      {bits.map((b, i) => (
        <div key={i} className="absolute top-0" style={{
          left: `${b.left}%`, width: b.w, height: b.round ? b.w : b.h, backgroundColor: b.color, borderRadius: b.round ? '50%' : 2,
          ['--sway' as string]: b.sway, ['--rot' as string]: b.rot, animation: `cel-fall ${b.dur}s linear ${b.delay}s both`,
        } as CSSProperties} />
      ))}
    </>
  )
}

function Fireworks() {
  const bursts = useMemo(() => Array.from({ length: 5 }, (_, k) => ({
    x: rand(12, 88), y: rand(10, 45), delay: k * 0.45 + rand(0, 0.2), color: pick(PALETTE),
    sparks: Array.from({ length: 26 }, (_, i) => {
      const a = (i / 26) * Math.PI * 2
      const r = rand(0.18, 0.32) * Math.min(VIEW_W, 480)
      return { dx: `${Math.cos(a) * r}px`, dy: `${Math.sin(a) * r}px` }
    }),
  })), [])
  return (
    <>
      {bursts.map((b, i) => (
        <div key={i} className="absolute" style={{ left: `${b.x}%`, top: `${b.y}%` }}>
          {b.sparks.map((s, j) => (
            <div key={j} className="absolute w-1.5 h-1.5 rounded-full" style={{
              backgroundColor: b.color, boxShadow: `0 0 8px ${b.color}`,
              ['--dx' as string]: s.dx, ['--dy' as string]: s.dy, animation: `cel-burst 1.1s ease-out ${b.delay}s both`,
            } as CSSProperties} />
          ))}
        </div>
      ))}
    </>
  )
}

function Rocket() {
  const stars = useMemo(() => Array.from({ length: 40 }, () => ({ x: rand(0, 100), y: rand(0, 100), d: rand(0, 1.5), s: rand(10, 18) })), [])
  return (
    <>
      {stars.map((s, i) => (
        <div key={i} className="absolute" style={{ left: `${s.x}%`, top: `${s.y}%`, fontSize: s.s, animation: `cel-flicker 1.6s ${s.d}s infinite` }}>✨</div>
      ))}
      <div className="absolute left-0 top-0 text-6xl sm:text-7xl" style={{ animation: 'cel-rocket 1.9s ease-in 0.1s both' }}>🚀</div>
      <div className="absolute inset-x-0 bottom-[12%] text-center text-sm font-bold tracking-[0.3em] text-yellow-300" style={{ animation: 'cel-rise 0.5s 1.2s both' }}>TO THE MOON</div>
    </>
  )
}

function Lightning() {
  return (
    <>
      <div className="absolute inset-0 bg-white" style={{ animation: 'cel-flash 1.4s ease-out both' }} />
      <svg className="absolute inset-0 w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none">
        {[[30, 'M30 0 L22 30 L34 32 L18 70'], [72, 'M72 0 L80 26 L68 30 L84 64']].map(([k, d]) => (
          <path key={k} d={d as string} fill="none" stroke="#fde047" strokeWidth="1.2" strokeLinejoin="bevel"
            style={{ strokeDasharray: 1200, filter: 'drop-shadow(0 0 3px #facc15)', animation: 'cel-draw 0.5s ease-out both' }} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
    </>
  )
}

function Rain() {
  const drops = useMemo(() => Array.from({ length: 45 }, () => ({
    left: rand(0, 96), e: pick(['🏓', '🔥', '⭐', '💥', '🏆', '🎉']), size: rand(22, 40), delay: rand(0, 1.2), dur: rand(2, 3),
    sway: `${rand(-8, 8)}vw`, rot: `${rand(-360, 360)}deg`,
  })), [])
  return (
    <>
      {drops.map((d, i) => (
        <div key={i} className="absolute top-0" style={{ left: `${d.left}%`, fontSize: d.size, ['--sway' as string]: d.sway, ['--rot' as string]: d.rot, animation: `cel-fall ${d.dur}s ease-in ${d.delay}s both` } as CSSProperties}>{d.e}</div>
      ))}
    </>
  )
}

function Disco() {
  return (
    <>
      <div className="absolute -inset-[50%] opacity-40" style={{
        background: 'repeating-conic-gradient(from 0deg, #f97316 0 10deg, transparent 10deg 30deg, #3b82f6 30deg 40deg, transparent 40deg 60deg, #ec4899 60deg 70deg, transparent 70deg 90deg)',
        animation: 'cel-spin 3s linear infinite',
      }} />
      <div className="absolute left-1/2 top-[6%] text-6xl sm:text-7xl origin-top" style={{ animation: 'cel-swing 1.6s ease-out both' }}>🪩</div>
    </>
  )
}

function Neon() {
  return (
    <div className="absolute inset-3 sm:inset-6 rounded-3xl border-4" style={{
      borderColor: '#ec4899', boxShadow: '0 0 18px #ec4899, inset 0 0 18px #ec4899', animation: 'cel-flicker 1.2s both',
    }} />
  )
}

const VISUALS: Record<Variant, { el: () => ReactNode; enter: string; glow: string }> = {
  confetti: { el: () => <Confetti />, enter: 'cel-zoom 0.6s both', glow: '#facc15' },
  fireworks: { el: () => <Fireworks />, enter: 'cel-bounce 0.7s 0.3s both', glow: '#3b82f6' },
  rocket: { el: () => <Rocket />, enter: 'cel-slam 0.6s 0.5s both', glow: '#22c55e' },
  lightning: { el: () => <Lightning />, enter: 'cel-zoom 0.35s both, cel-shake 0.4s 0.35s 2', glow: '#fde047' },
  rain: { el: () => <Rain />, enter: 'cel-slam 0.6s both', glow: '#f97316' },
  disco: { el: () => <Disco />, enter: 'cel-bounce 0.7s 0.6s both', glow: '#ec4899' },
  neon: { el: () => <Neon />, enter: 'cel-flicker 1.2s both', glow: '#ec4899' },
}

/** Every stat for the game in one list; the burn (if any) stands out in red */
function StatsList({ facts }: { facts: Fact[] | null }) {
  if (!facts) {
    return (
      <div className="space-y-2" aria-label="Loading stats">
        {[0, 1, 2].map(i => <div key={i} className="h-9 rounded-xl bg-white/5 animate-pulse" />)}
      </div>
    )
  }
  if (facts.length === 0) return null
  return (
    <ul className="space-y-2">
      {facts.map((fact, i) => (
        <li
          key={i}
          dir="auto"
          className={`px-3 py-2 rounded-xl text-start text-sm sm:text-base font-medium break-words ${
            fact.roast ? 'bg-red-500/20 border border-red-500/50 text-red-100' : 'bg-white/[0.06] text-gray-100'
          }`}
          style={{ animation: `cel-rise 0.35s ${0.08 * i}s both`, unicodeBidi: 'plaintext' }}
        >
          {fact.roast ? (
            <>
              <div className="text-xs text-red-300/90 mb-0.5">
                🗣️ <bdi className="font-semibold text-red-200">{fact.who}</bdi> to <bdi className="font-semibold text-red-200">{fact.to}</bdi>:
              </div>
              <div className="text-base"><bdi>{fact.text}</bdi> {fact.roastId ? <BurnVote roastId={fact.roastId} /> : '🔥'}</div>
            </>
          ) : (
            <>
              {fact.who && <><bdi className="font-semibold text-accent">{fact.who}</bdi>{' '}</>}
              <bdi>{fact.text}</bdi>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Tap the 🔥 to vote the burn towards Burn of the Season */
function BurnVote({ roastId }: { roastId: string }) {
  const [fired, setFired] = useState(() => hasFired(roastId))
  const vote = async (e: React.MouseEvent) => {
    e.stopPropagation()
    setFired(f => !f)
    try {
      await toggleFire(roastId)
      invalidateRoasts()
    } catch {
      setFired(hasFired(roastId))
    }
  }
  return (
    <button
      type="button"
      onClick={vote}
      aria-pressed={fired}
      title="Vote for Burn of the Season"
      className={`inline-flex items-center gap-1 align-middle ml-1 px-2 py-0.5 rounded-full text-xs font-semibold border transition-all ${
        fired ? 'bg-red-500/40 border-red-300 text-white scale-110' : 'border-red-400/50 text-red-200 hover:bg-red-500/20'
      }`}
    >
      🔥 {fired ? 'Voted' : 'Vote'}
    </button>
  )
}

const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`
const deltaColor = (n: number) => (n >= 0 ? 'text-success' : 'text-error')

function GameRow({ c, big }: { c: MatchCelebration; big: boolean }) {
  return (
    <div className={`grid grid-cols-[1fr_auto_1fr] items-start ${big ? 'gap-3' : 'gap-2 rounded-xl bg-white/[0.04] px-2 py-1.5'}`}>
      <div className="min-w-0">
        <div className={`${big ? 'text-lg' : 'text-sm'} font-bold text-white break-words`}><bdi>{c.winnerName}</bdi></div>
        <div className={`${big ? 'text-xl' : 'text-sm'} font-display font-bold ${deltaColor(c.winnerDelta)}`}>{signed(c.winnerDelta)}</div>
      </div>
      <div className={`${big ? 'text-3xl' : 'text-xl self-center'} font-display font-bold text-white whitespace-nowrap`}>{c.winnerScore}–{c.loserScore}</div>
      <div className="min-w-0">
        <div className={`${big ? 'text-lg' : 'text-sm'} font-bold text-gray-300 break-words`}><bdi>{c.loserName}</bdi></div>
        <div className={`${big ? 'text-xl' : 'text-sm'} font-display font-bold ${deltaColor(c.loserDelta)}`}>{signed(c.loserDelta)}</div>
      </div>
    </div>
  )
}

/** Each player's points summed over all the games, for players with more than one */
function NetPoints({ games }: { games: MatchCelebration[] }) {
  const rows = useMemo(() => {
    const byId = new Map<string, { name: string; net: number; played: number }>()
    const add = (id: string, name: string, d: number) => {
      const r = byId.get(id) ?? { name, net: 0, played: 0 }
      byId.set(id, { name, net: r.net + d, played: r.played + 1 })
    }
    for (const g of games) {
      add(g.winnerId, g.winnerName, g.winnerDelta)
      add(g.loserId, g.loserName, g.loserDelta)
    }
    return [...byId.values()].filter(r => r.played > 1).sort((a, b) => b.net - a.net)
  }, [games])
  if (!rows.length) return null
  return (
    <div className="mt-3 flex flex-wrap justify-center gap-2">
      {rows.map(r => (
        <span key={r.name} className="rounded-full bg-white/[0.08] px-3 py-1 text-sm font-semibold text-gray-100">
          <bdi>{r.name}</bdi> <span className={deltaColor(r.net)}>{signed(r.net)}</span>
        </span>
      ))}
    </div>
  )
}

function CelebrationView({ games, variant, facts, onClose }: { games: MatchCelebration[]; variant: Variant; facts: Fact[] | null; onClose: () => void }) {
  const { title, tagline } = useMemo(() => headlineFor(games), [games])
  const reduced = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, [])
  const v = VISUALS[variant]

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-[100] overflow-hidden bg-black/70 backdrop-blur-[2px] select-none"
      style={{ animation: 'cel-in 0.3s ease-out both' }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-variant={variant}
    >
      {!reduced && <div className="absolute inset-0 pointer-events-none">{v.el()}</div>}
      <div
        className="absolute inset-0 flex items-center justify-center px-4"
        style={{ paddingTop: 'calc(1rem + env(safe-area-inset-top))', paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
      >
        <div
          className="relative w-full max-w-sm max-h-full overflow-y-auto rounded-3xl border border-white/10 bg-background/85 backdrop-blur-md px-5 pt-10 pb-5 text-center shadow-2xl"
          style={{ animation: reduced ? undefined : 'cel-zoom 0.5s 0.35s both', boxShadow: `0 0 40px ${v.glow}55` }}
        >
          <button
            onClick={onClose}
            aria-label="Close"
            className="absolute top-3 right-3 w-9 h-9 flex items-center justify-center rounded-full bg-white/10 text-gray-200 text-lg hover:bg-white/20 active:scale-95 transition"
          >
            ✕
          </button>

          <div style={{ animation: reduced ? undefined : v.enter }}>
            <div
              className="font-display font-black leading-none tracking-tight text-white break-words"
              style={{ fontSize: 'clamp(2rem, 11vw, 3.25rem)', textShadow: `0 0 18px ${v.glow}, 0 0 42px ${v.glow}` }}
            >
              {title}
            </div>
          </div>
          <div className="mt-2 text-sm text-gray-300">{tagline}</div>

          {games.length === 1 ? (
            <div className="mt-5"><GameRow c={games[0]} big /></div>
          ) : (
            <>
              <div className="mt-5 mb-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500 text-left">{games.length} games</div>
              <div className="space-y-1.5">
                {games.map(g => <GameRow key={g.matchId} c={g} big={false} />)}
              </div>
              <NetPoints games={games} />
            </>
          )}

          <div className="mt-5 text-left">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500">Stats</div>
            <StatsList facts={facts} />
          </div>
        </div>
      </div>
    </div>
  )
}

/** Full-screen celebration after saving games; one popup per save, a different animation each time */
export function MatchCelebrationHost() {
  const [queue, setQueue] = useState<{ id: number; games: MatchCelebration[]; variant: Variant; facts: Fact[] | null }[]>([])

  useEffect(() => {
    let nextId = 0
    const onSaved = (e: Event) => {
      const games = (e as CustomEvent<MatchCelebration[]>).detail
      const id = ++nextId
      setQueue(q => [...q, { id, games, variant: nextVariant(), facts: null }])
      buildFacts(games)
        .then(facts => setQueue(q => q.map(item => (item.id === id ? { ...item, facts } : item))))
        .catch(() => {})
    }
    const onVisible = () => document.visibilityState === 'visible' && primeFacts()
    primeFacts()
    window.addEventListener(MATCH_SAVED_EVENT, onSaved)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener(MATCH_SAVED_EVENT, onSaved)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const current = queue[0]
  const close = useMemo(() => () => setQueue(q => q.slice(1)), [])
  if (!current) return null
  return (
    <>
      <style>{CSS}</style>
      <CelebrationView key={current.id} games={current.games} variant={current.variant} facts={current.facts} onClose={close} />
    </>
  )
}
