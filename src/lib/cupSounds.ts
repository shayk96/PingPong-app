/**
 * Cup sound effects, synthesized with the Web Audio API (no audio files).
 * Browsers only allow sound after a user gesture, so the context is created lazily on the first play.
 */

const MUTE_KEY = 'pingpong:cup-muted'

let ctx: AudioContext | null = null

function audio(): AudioContext | null {
  if (typeof window === 'undefined' || isCupMuted()) return null
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  ctx ??= new Ctor()
  if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  return ctx
}

export function isCupMuted(): boolean {
  return localStorage.getItem(MUTE_KEY) === '1'
}

export function setCupMuted(muted: boolean) {
  localStorage.setItem(MUTE_KEY, muted ? '1' : '0')
}

function tone(c: AudioContext, freq: number, start: number, dur: number, opts: { type?: OscillatorType; gain?: number; slideTo?: number } = {}) {
  const osc = c.createOscillator()
  const g = c.createGain()
  osc.type = opts.type ?? 'sine'
  osc.frequency.setValueAtTime(freq, start)
  if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(opts.slideTo, start + dur)
  const peak = opts.gain ?? 0.25
  g.gain.setValueAtTime(0.0001, start)
  g.gain.exponentialRampToValueAtTime(peak, start + 0.01)
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur)
  osc.connect(g).connect(c.destination)
  osc.start(start)
  osc.stop(start + dur + 0.02)
}

function noise(c: AudioContext, start: number, dur: number, opts: { gain?: number; freq?: number; q?: number } = {}) {
  const buffer = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  const src = c.createBufferSource()
  src.buffer = buffer
  const filter = c.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.value = opts.freq ?? 1500
  filter.Q.value = opts.q ?? 0.8
  const g = c.createGain()
  const peak = opts.gain ?? 0.2
  g.gain.setValueAtTime(0.0001, start)
  g.gain.exponentialRampToValueAtTime(peak, start + dur * 0.2)
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur)
  src.connect(filter).connect(g).connect(c.destination)
  src.start(start)
}

/** A ball bouncing on the table: a few "pok"s, each quicker and softer */
function bounces(c: AudioContext, t: number, count = 3) {
  let gap = 0.16
  let gain = 0.35
  for (let i = 0; i < count; i++) {
    tone(c, 1900, t, 0.05, { type: 'triangle', gain, slideTo: 900 })
    noise(c, t, 0.03, { gain: gain * 0.4, freq: 3000, q: 2 })
    t += gap
    gap *= 0.7
    gain *= 0.7
  }
}

const SOUNDS = {
  /** Tapping a game to score it */
  tap(c: AudioContext, t: number) {
    tone(c, 1400, t, 0.06, { type: 'triangle', gain: 0.2, slideTo: 1000 })
  },
  /** Drawing the bracket: lottery balls tumbling, then a "ta-da" as the names land */
  draw(c: AudioContext, t: number) {
    for (let i = 0; i < 16; i++) {
      const at = t + i * 0.045 + Math.random() * 0.02
      tone(c, 500 + Math.random() * 900, at, 0.04, { type: 'triangle', gain: 0.12 })
    }
    noise(c, t, 0.75, { gain: 0.06, freq: 900, q: 0.6 })
    tone(c, 784, t + 0.8, 0.12, { type: 'square', gain: 0.08 })
    tone(c, 1046, t + 0.92, 0.35, { type: 'square', gain: 0.09 })
  },
  /** The draw is made and the cup begins: drum roll + rising horn */
  start(c: AudioContext, t: number) {
    for (let i = 0; i < 10; i++) noise(c, t + i * 0.05, 0.05, { gain: 0.12 + i * 0.015, freq: 250, q: 1 })
    ;[392, 523, 659, 784].forEach((f, i) => tone(c, f, t + 0.55 + i * 0.11, 0.22, { type: 'square', gain: 0.09 }))
    tone(c, 1046, t + 0.99, 0.5, { type: 'square', gain: 0.1 })
  },
  /** A cup game is saved: bouncing ball + a short "ding" */
  score(c: AudioContext, t: number) {
    bounces(c, t)
    tone(c, 880, t + 0.42, 0.18, { gain: 0.18 })
    tone(c, 1320, t + 0.52, 0.3, { gain: 0.16 })
  },
  /** Someone is knocked out: sad trombone */
  knockout(c: AudioContext, t: number) {
    ;[392, 370, 349].forEach((f, i) => tone(c, f, t + i * 0.28, 0.26, { type: 'sawtooth', gain: 0.08 }))
    tone(c, 330, t + 0.84, 0.7, { type: 'sawtooth', gain: 0.08, slideTo: 300 })
  },
  /** The cup has a champion: fanfare + crowd cheering */
  champion(c: AudioContext, t: number) {
    const notes: [number, number, number][] = [[523, 0, 0.14], [523, 0.15, 0.14], [523, 0.3, 0.14], [659, 0.45, 0.4], [587, 0.9, 0.14], [659, 1.05, 0.14], [784, 1.2, 0.9]]
    notes.forEach(([f, at, d]) => {
      tone(c, f, t + at, d, { type: 'square', gain: 0.1 })
      tone(c, f / 2, t + at, d, { type: 'triangle', gain: 0.12 })
    })
    noise(c, t + 0.4, 2.6, { gain: 0.16, freq: 1200, q: 0.4 })
    for (let i = 0; i < 14; i++) noise(c, t + 0.5 + Math.random() * 2, 0.04, { gain: 0.12, freq: 2500, q: 3 })
  },
  /** Undoing the last game: a rewind slide down */
  undo(c: AudioContext, t: number) {
    tone(c, 900, t, 0.35, { type: 'sawtooth', gain: 0.07, slideTo: 200 })
  },
  pause(c: AudioContext, t: number) {
    tone(c, 660, t, 0.12, { gain: 0.18 })
    tone(c, 440, t + 0.13, 0.2, { gain: 0.18 })
  },
  resume(c: AudioContext, t: number) {
    tone(c, 440, t, 0.12, { gain: 0.18 })
    tone(c, 660, t + 0.13, 0.2, { gain: 0.18 })
  },
  /** Cancelling the cup: a low buzzer */
  cancel(c: AudioContext, t: number) {
    tone(c, 110, t, 0.5, { type: 'square', gain: 0.08 })
    tone(c, 116, t, 0.5, { type: 'square', gain: 0.08 })
  },
}

export type CupSound = keyof typeof SOUNDS

/** Call at the start of a click handler whose sound plays only after an await (iOS needs the gesture) */
export function unlockCupSound() {
  audio()
}

export function playCupSound(sound: CupSound) {
  const c = audio()
  if (!c) return
  try {
    SOUNDS[sound](c, c.currentTime + 0.02)
  } catch {
    // Sound is decoration; never let it break the cup
  }
}
