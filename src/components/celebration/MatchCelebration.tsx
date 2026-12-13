import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { MATCH_SAVED_EVENT, type MatchCelebration } from '../../lib/api'
import { buildFacts, primeFacts, type Fact } from '../../lib/celebrationFacts'

const LAST_VARIANT_KEY = 'pingpong:last-celebration'
const VARIANTS = ['strike', 'confetti', 'fireworks', 'rocket', 'lightning', 'rain', 'disco', 'kickline', 'neon', 'split'] as const
type Variant = (typeof VARIANTS)[number]

const VIEW_W = typeof window === 'undefined' ? 400 : window.innerWidth
/** Pin width that keeps a row of ten on a narrow phone */
const PIN_SMALL = Math.max(14, Math.min(22, Math.floor(VIEW_W / 17)))
const PIN_SPACING = Math.max(16, Math.min(22, Math.floor(VIEW_W / 18)))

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
  normal: ['SMASH!', 'WHAM!', 'BOOM!', 'CHEF’S KISS! 👌', 'NICE ONE!', 'STRIKE! 🎳', 'POW!'],
} as const

const TAGLINES = {
  bagel: ['Not a single point. Ouch.', 'Someone bring a tissue', 'That was a donation'],
  upset: ['The underdog bites back', 'Rankings are just numbers', 'Did that really happen?'],
  buster: ['The party is over', 'All good things come to an end', 'Somebody had to do it'],
  streak: ['Somebody stop this person', 'Is anyone able to beat them?', 'The table is shaking'],
  clutch: ['Won it when it mattered', 'Pure nerves', 'Too close to watch'],
  crush: ['Someone call an ambulance 🚑', 'That was personal', 'No mercy today'],
  normal: ['Job done', 'Another one in the bag', 'Clean work', 'Right in the pocket'],
} as const

function headlineFor(c: MatchCelebration): { title: string; tagline: string } {
  const margin = c.winnerScore - c.loserScore
  const kind: keyof typeof TITLES =
    c.loserScore === 0 ? 'bagel'
    : c.upset && c.ratingGap >= 50 ? 'upset'
    : c.brokenStreak >= 3 ? 'buster'
    : c.winStreak >= 3 ? 'streak'
    : c.loserScore >= 10 ? 'clutch'
    : margin >= 7 ? 'crush'
    : 'normal'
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
@keyframes cel-ball-up { 0% { transform: translate(-50%, 60vh) scale(1.6) rotate(0) } 100% { transform: translate(-50%, 0) scale(0.55) rotate(720deg) } }
@keyframes cel-pin-fly { 0%, 30% { transform: translate(0, 0) rotate(0); opacity: 1 } 100% { transform: translate(var(--dx), var(--dy)) rotate(var(--rot)); opacity: 0 } }
@keyframes cel-fall { from { transform: translate(0, -15vh) rotate(0) } to { transform: translate(var(--sway), 115vh) rotate(var(--rot)) } }
@keyframes cel-burst { 0% { transform: translate(0, 0) scale(1); opacity: 1 } 100% { transform: translate(var(--dx), var(--dy)) scale(0.3); opacity: 0 } }
@keyframes cel-rocket { 0% { transform: translate(-15vw, 110vh) rotate(0) } 100% { transform: translate(115vw, -30vh) rotate(0) } }
@keyframes cel-flash { 0%, 100% { opacity: 0 } 6% { opacity: 0.9 } 10% { opacity: 0 } 16% { opacity: 0.7 } 22% { opacity: 0 } }
@keyframes cel-draw { from { stroke-dashoffset: 1200 } to { stroke-dashoffset: 0 } }
@keyframes cel-spin { to { transform: rotate(360deg) } }
@keyframes cel-swing { 0% { transform: translate(-50%, -60vh) } 35% { transform: translate(-50%, 0) rotate(12deg) } 55% { transform: translate(-50%, 0) rotate(-10deg) } 75% { transform: translate(-50%, 0) rotate(6deg) } 100% { transform: translate(-50%, 0) rotate(0) } }
@keyframes cel-hop { 0%, 100% { transform: translateY(0) rotate(0) } 25% { transform: translateY(-38px) rotate(-12deg) } 50% { transform: translateY(0) rotate(0) } 75% { transform: translateY(-20px) rotate(10deg) } }
@keyframes cel-roll { from { transform: translateX(-20vw) rotate(0) } to { transform: translateX(120vw) rotate(1080deg) } }
@keyframes cel-split-l { 0%, 35% { transform: translate(0, 0) rotate(0) } 100% { transform: translate(-40vw, -20vh) rotate(-300deg); opacity: 0 } }
@keyframes cel-split-r { 0%, 35% { transform: translate(0, 0) rotate(0) } 100% { transform: translate(40vw, -20vh) rotate(300deg); opacity: 0 } }
@keyframes cel-ball-across { 0% { transform: translate(-50%, 60vh) scale(1.4) } 40% { transform: translate(-50%, 0) scale(0.7) } 100% { transform: translate(-50%, -70vh) scale(0.3) } }
`

function Pin({ size = 28, style }: { size?: number; style?: CSSProperties }) {
  return (
    <svg width={size} height={size * 2.5} viewBox="0 0 20 50" style={style}>
      <path d="M10 0C6 0 5 4 5.5 8 6 11 7 13 6.5 16 4 22 2 28 2.5 36 3 44 6 50 10 50s7-6 7.5-14c.5-8-1.5-14-4-20-.5-3 .5-5 1-8C15 4 14 0 10 0Z" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="0.6" />
      <rect x="6.2" y="12.2" width="7.6" height="1.5" fill="#dc2626" />
      <rect x="6" y="15" width="8" height="1.5" fill="#dc2626" />
    </svg>
  )
}

function Ball({ size = 70, style }: { size?: number; style?: CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" style={style}>
      <defs>
        <radialGradient id="cel-ball" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#c084fc" />
          <stop offset="100%" stopColor="#3b0764" />
        </radialGradient>
      </defs>
      <circle cx="20" cy="20" r="19" fill="url(#cel-ball)" />
      <circle cx="15" cy="13" r="2.4" fill="#1e1b4b" />
      <circle cx="22" cy="11" r="2.4" fill="#1e1b4b" />
      <circle cx="19" cy="19" r="2.8" fill="#1e1b4b" />
    </svg>
  )
}

/** Ten pins in bowling formation, front pin at the bottom */
const PIN_ROWS = [[0], [-1, 1], [-2, 0, 2], [-3, -1, 1, 3]]

function Strike() {
  const pins = useMemo(() => PIN_ROWS.flatMap((row, r) => row.map(c => ({
    x: c * PIN_SPACING, y: -r * PIN_SPACING * 1.2, dx: `${rand(-45, 45)}vw`, dy: `${rand(-60, -10)}vh`, rot: `${rand(-720, 720)}deg`,
  }))), [])
  return (
    <>
      <div className="absolute left-1/2 top-[22%]">
        {pins.map((p, i) => (
          <div key={i} className="absolute" style={{ left: p.x - PIN_SPACING * 0.6, top: p.y, ['--dx' as string]: p.dx, ['--dy' as string]: p.dy, ['--rot' as string]: p.rot, animation: 'cel-pin-fly 1.6s ease-out 0.55s forwards' } as CSSProperties}>
            <Pin size={PIN_SPACING * 1.2} />
          </div>
        ))}
      </div>
      <div className="absolute left-1/2 top-[30%]" style={{ animation: 'cel-ball-up 0.75s cubic-bezier(.3,.6,.4,1) forwards, cel-fade 1.4s 0.5s forwards' }}>
        <Ball size={Math.min(70, VIEW_W / 6)} />
      </div>
    </>
  )
}

function Split() {
  return (
    <>
      <div className="absolute left-1/2 top-[24%] flex gap-[46vw] -translate-x-1/2">
        <div style={{ animation: 'cel-split-l 1.8s ease-out 0.6s forwards' }}><Pin size={34} /></div>
        <div style={{ animation: 'cel-split-r 1.8s ease-out 0.6s forwards' }}><Pin size={34} /></div>
      </div>
      <div className="absolute left-1/2 top-[30%]" style={{ animation: 'cel-ball-across 1.4s ease-in forwards' }}>
        <Ball size={60} />
      </div>
    </>
  )
}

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
    left: rand(0, 96), e: pick(['🏓', '🎳', '🔥', '⭐', '💥', '🏆', '🎉']), size: rand(22, 40), delay: rand(0, 1.2), dur: rand(2, 3),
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

function Kickline() {
  return (
    <>
      <div className="absolute inset-x-0 bottom-[14%] flex justify-center gap-[1.5vw]">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} style={{ animation: `cel-hop 0.9s ease-in-out ${i * 0.08}s 3` }}><Pin size={PIN_SMALL} /></div>
        ))}
      </div>
      <div className="absolute bottom-[6%] left-0" style={{ animation: 'cel-roll 2.6s linear 0.3s both' }}><Ball size={40} /></div>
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
  strike: { el: () => <Strike />, enter: 'cel-zoom 0.6s 0.8s both', glow: '#f97316' },
  split: { el: () => <Split />, enter: 'cel-bounce 0.7s 0.9s both', glow: '#a855f7' },
  confetti: { el: () => <Confetti />, enter: 'cel-zoom 0.6s both', glow: '#facc15' },
  fireworks: { el: () => <Fireworks />, enter: 'cel-bounce 0.7s 0.3s both', glow: '#3b82f6' },
  rocket: { el: () => <Rocket />, enter: 'cel-slam 0.6s 0.5s both', glow: '#22c55e' },
  lightning: { el: () => <Lightning />, enter: 'cel-zoom 0.35s both, cel-shake 0.4s 0.35s 2', glow: '#fde047' },
  rain: { el: () => <Rain />, enter: 'cel-slam 0.6s both', glow: '#f97316' },
  disco: { el: () => <Disco />, enter: 'cel-bounce 0.7s 0.6s both', glow: '#ec4899' },
  kickline: { el: () => <Kickline />, enter: 'cel-zoom 0.6s both', glow: '#14b8a6' },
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
          {fact.roast && <span className="mr-1">🔥</span>}
          {fact.who && <><bdi className={`font-semibold ${fact.roast ? 'text-red-300' : 'text-accent'}`}>{fact.who}</bdi>{fact.roast ? ': ' : ' '}</>}
          <bdi>{fact.text}</bdi>
        </li>
      ))}
    </ul>
  )
}

function CelebrationView({ c, variant, facts, onClose }: { c: MatchCelebration; variant: Variant; facts: Fact[] | null; onClose: () => void }) {
  const { title, tagline } = useMemo(() => headlineFor(c), [c])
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

          <div className="mt-4 text-lg font-bold text-white break-words">
            <bdi>{c.winnerName}</bdi> <span className="text-gray-400 font-normal">beats</span> <bdi>{c.loserName}</bdi>
          </div>
          <div className="text-3xl font-display font-bold text-white">{c.winnerScore}–{c.loserScore}</div>

          <div className="mt-5 text-left">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500">Stats</div>
            <StatsList facts={facts} />
          </div>
        </div>
      </div>
    </div>
  )
}

/** Full-screen bowling-alley style celebration after every saved game; a different animation each time */
export function MatchCelebrationHost() {
  const [queue, setQueue] = useState<{ id: number; c: MatchCelebration; variant: Variant; facts: Fact[] | null }[]>([])

  useEffect(() => {
    let nextId = 0
    const onSaved = (e: Event) => {
      const c = (e as CustomEvent<MatchCelebration>).detail
      const id = ++nextId
      setQueue(q => [...q, { id, c, variant: nextVariant(), facts: null }])
      buildFacts(c)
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
      <CelebrationView key={current.id} c={current.c} variant={current.variant} facts={current.facts} onClose={close} />
    </>
  )
}
