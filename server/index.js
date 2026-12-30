/**
 * Express server with MongoDB storage
 * Works both standalone (node server/index.js) and as a Vercel serverless function
 */

import express from 'express'
import cors from 'cors'
import mongoose from 'mongoose'
import dotenv from 'dotenv'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { readFileSync, existsSync } from 'fs'

dotenv.config()

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const app = express()
const PORT = process.env.PORT || 3001

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/pingpong'
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '207902602'
const DELETE_PLAYER_PASSWORD = process.env.DELETE_PLAYER_PASSWORD || 'pingpong1234'

// Cached MongoDB connection for serverless cold starts
let isConnected = false
async function connectDB() {
  if (isConnected) return
  if (mongoose.connection.readyState === 1) {
    isConnected = true
    return
  }
  await mongoose.connect(MONGODB_URI)
  isConnected = true
}

app.use(cors())
app.use(express.json())

// Ensure DB is connected and season exists before handling any request (serverless-safe)
app.use(async (req, res, next) => {
  try {
    await connectDB()
    await ensureSeasonExists()
    next()
  } catch (err) {
    res.status(500).json({ error: 'Database connection failed' })
  }
})

// ============ MongoDB Schemas ============

const userSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  displayName: { type: String, required: true },
  eloRating: { type: Number, default: 800 },
  wins: { type: Number, default: 0 },
  losses: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
  lastPlayedAt: { type: Date, default: Date.now },
  seasonWins: [{ type: Number }], // Array of season numbers this player has won
  // First season the player no longer takes part in (left the company); history is kept
  retiredFromSeason: { type: Number, default: null }
})

function isRetiredIn(player, seasonNumber) {
  return player.retiredFromSeason != null && seasonNumber >= player.retiredFromSeason
}

/**
 * Sort season standings by ELO. Two players level on ELO are split by their
 * head-to-head wins that season; ties of three or more (or a level head-to-head)
 * go to win rate, then games played. Keep in sync with src/lib/tiebreak.ts.
 */
function sortStandings(entries, seasonMatches) {
  const games = e => e.wins + e.losses
  const winRate = e => (games(e) > 0 ? e.wins / games(e) : 0)
  const byElo = [...entries].sort((a, b) => b.eloRating - a.eloRating)
  const result = []
  for (let i = 0; i < byElo.length;) {
    let j = i
    while (j < byElo.length && byElo[j].eloRating === byElo[i].eloRating) j++
    const group = byElo.slice(i, j)
    const h2h = {}
    if (group.length === 2) {
      const [a, b] = group.map(e => e.playerId)
      for (const m of seasonMatches) {
        if ((m.winnerId === a && m.loserId === b) || (m.winnerId === b && m.loserId === a)) {
          h2h[m.winnerId] = (h2h[m.winnerId] || 0) + 1
        }
      }
    }
    group.sort((x, y) =>
      (h2h[y.playerId] || 0) - (h2h[x.playerId] || 0) ||
      winRate(y) - winRate(x) ||
      games(y) - games(x)
    )
    result.push(...group)
    i = j
  }
  return result
}

const matchSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  playerAId: { type: String, required: true },
  playerBId: { type: String, required: true },
  playerAScore: { type: Number, required: true },
  playerBScore: { type: Number, required: true },
  winnerId: { type: String, required: true },
  loserId: { type: String, required: true },
  matchType: { type: Number, default: 11 },
  winnerEloDelta: { type: Number, required: true },
  loserEloDelta: { type: Number, required: true },
  createdAt: { type: Date, default: Date.now },
  seasonNumber: { type: Number, default: 1 },
  playerALuckyPoints: { type: Number, default: 0 },
  playerBLuckyPoints: { type: Number, default: 0 },
  reactions: { type: mongoose.Schema.Types.Mixed, default: {} }, // emoji -> count
  comments: [{
    _id: false,
    id: String,
    author: String,
    text: String,
    createdAt: { type: Date, default: Date.now },
  }],
})

// ELO History schema - tracks rating changes over time
const eloHistorySchema = new mongoose.Schema({
  playerId: { type: String, required: true, index: true },
  eloRating: { type: Number, required: true },
  matchId: { type: String }, // null for initial rating
  timestamp: { type: Date, default: Date.now }
})

const seasonSchema = new mongoose.Schema({
  seasonNumber: { type: Number, required: true, unique: true },
  startedAt: { type: Date, default: Date.now },
  endsAt: { type: Date, default: null },
  endedAt: { type: Date, default: null },
  isActive: { type: Boolean, default: true },
  winnerId: { type: String, default: null },
  winnerName: { type: String, default: null },
  finalStandings: [{
    playerId: String,
    displayName: String,
    eloRating: Number,
    wins: Number,
    losses: Number
  }]
})

const roomSchema = new mongoose.Schema({
  phase: { type: String, default: 'setup' },
  roomPlayerIds: [String],
  allSessionPlayerIds: [String],
  mode: { type: String, default: '3-player' },
  matches: { type: mongoose.Schema.Types.Mixed, default: [] },
  currentMatchIndex: { type: Number, default: 0 },
  roundNumber: { type: Number, default: 1 },
  playedPairs: [String],
  gamesPlayedCount: { type: mongoose.Schema.Types.Mixed, default: {} },
  pastRounds: { type: mongoose.Schema.Types.Mixed, default: [] },
  oddMatchAdded: { type: Boolean, default: false },
  updatedAt: { type: Date, default: Date.now },
})

const User = mongoose.model('User', userSchema)
const Match = mongoose.model('Match', matchSchema)
const EloHistory = mongoose.model('EloHistory', eloHistorySchema)
const Season = mongoose.model('Season', seasonSchema)
const Room = mongoose.model('Room', roomSchema)

// Knockout cup. The bracket is derived on the client from `slots` (first-round draw,
// null = bye) and `results` (keyed by bracket match key).
const cupSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  name: String,
  status: { type: String, default: 'active' }, // active | paused | completed | cancelled
  seasonNumber: Number,
  seedIds: [String],
  slots: { type: [mongoose.Schema.Types.Mixed], default: [] },
  placementMatches: { type: Boolean, default: false },
  results: { type: mongoose.Schema.Types.Mixed, default: {} },
  order: { type: [String], default: [] }, // game keys to play first, in this order (set by hand)
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { minimize: false })
const Cup = mongoose.model('Cup', cupSchema)

// Burn Book: user-submitted roast lines, shown on demand and in post-game celebrations
const roastSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  text: { type: String, required: true },
  speaker: { type: String, enum: ['winner', 'loser', 'any'], default: 'any' }, // who it makes sense coming from
  fires: { type: mongoose.Schema.Types.Mixed, default: {} }, // season number -> 🔥 votes that season
  createdAt: { type: Date, default: Date.now },
})
const Roast = mongoose.model('Roast', roastSchema)
const ROAST_SPEAKERS = ['winner', 'loser', 'any']
const roastJson = r => ({ id: r.id, text: r.text, speaker: r.speaker || 'any', fires: r.fires || {}, createdAt: r.createdAt })

// Generate unique ID
function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2)
}

// ============ Inactivity Settings ============

const INACTIVITY_GRACE_DAYS = 14 // Days before player is hidden (no ELO penalty on return)

/**
 * Check if player should be hidden (inactive for more than grace period)
 */
function isPlayerInactive(lastPlayedAt) {
  if (!lastPlayedAt) return false
  
  const now = new Date()
  const daysSinceLastPlayed = Math.floor((now - new Date(lastPlayedAt)) / (1000 * 60 * 60 * 24))
  
  return daysSinceLastPlayed > INACTIVITY_GRACE_DAYS
}

// ============ Auto Season End ============

// Season end dates by season number (end of the given day, inclusive)
const SEASON_END_DATES = {
  1: new Date('2026-09-24T23:59:59'),
  2: new Date('2026-12-23T23:59:59+02:00'), // last day to play is 23 Dec (Israel time)
  3: new Date('2027-03-25T23:59:59'),
  4: new Date('2027-06-17T23:59:59'),
  5: new Date('2027-09-23T23:59:59'),
  6: new Date('2027-12-23T23:59:59'),
}

/**
 * Check if the active season has reached its end date.
 * If so, automatically end it and start a new one.
 * Returns the new season if one was created, or null.
 */
async function checkAndEndSeason() {
  try {
    const currentSeason = await Season.findOne({ isActive: true })
    if (!currentSeason || !currentSeason.endsAt) return null
    if (new Date() < new Date(currentSeason.endsAt)) return null

    console.log(`⏰ Season ${currentSeason.seasonNumber} has reached its end date. Ending automatically...`)

    const players = (await User.find()).filter(p => !isRetiredIn(p, currentSeason.seasonNumber))
    const seasonMatches = await Match.find({ seasonNumber: currentSeason.seasonNumber })

    const seasonStats = {}
    for (const p of players) {
      seasonStats[p.id] = { wins: 0, losses: 0 }
    }
    for (const m of seasonMatches) {
      if (seasonStats[m.winnerId]) seasonStats[m.winnerId].wins++
      if (seasonStats[m.loserId]) seasonStats[m.loserId].losses++
    }

    const finalStandings = sortStandings(
      players.map(p => ({
        playerId: p.id,
        displayName: p.displayName,
        eloRating: p.eloRating,
        wins: seasonStats[p.id]?.wins || 0,
        losses: seasonStats[p.id]?.losses || 0
      })),
      seasonMatches
    )
    const champion = sortStandings(finalStandings.filter(s => s.wins + s.losses >= 5), seasonMatches)[0]
    const winner = champion ? { id: champion.playerId, displayName: champion.displayName } : null

    currentSeason.isActive = false
    currentSeason.endedAt = new Date()
    currentSeason.winnerId = winner?.id || null
    currentSeason.winnerName = winner?.displayName || null
    currentSeason.finalStandings = finalStandings
    await currentSeason.save()

    if (winner) {
      await User.updateOne(
        { id: winner.id },
        { $addToSet: { seasonWins: currentSeason.seasonNumber } }
      )
      console.log(`👑 Season ${currentSeason.seasonNumber} Champion: ${winner.displayName}`)
    }

    await User.updateMany({}, { $set: { eloRating: 800 } })

    const newSeasonNumber = currentSeason.seasonNumber + 1
    const newEndsAt = SEASON_END_DATES[newSeasonNumber] || null

    const newSeason = new Season({
      seasonNumber: newSeasonNumber,
      startedAt: new Date(),
      endsAt: newEndsAt,
      isActive: true
    })
    await newSeason.save()

    const now = new Date()
    const freshHistoryEntries = players.map(p => ({
      playerId: p.id,
      eloRating: 800,
      matchId: null,
      timestamp: now
    }))
    if (freshHistoryEntries.length > 0) {
      await EloHistory.insertMany(freshHistoryEntries)
    }

    console.log(`🏆 Season ${newSeasonNumber} started (ends ${newEndsAt.toISOString().slice(0, 10)})`)
    return newSeason
  } catch (err) {
    console.error('Error in auto season end:', err.message)
    return null
  }
}

// ============ Enhanced ELO Calculation ============

/**
 * Get K-factor based on number of games played
 * New players have more volatile ratings, experienced players are more stable
 */
function getKFactor(gamesPlayed) {
  if (gamesPlayed < 10) return 40  // New player - high volatility
  if (gamesPlayed < 30) return 32  // Intermediate - standard
  return 24                         // Experienced - more stable
}

/**
 * Calculate margin multiplier based on score difference
 * Winning by more points gives a bonus
 */
function getMarginMultiplier(winnerScore, loserScore) {
  const pointDifference = winnerScore - loserScore
  // Minimum difference is 2 (must win by 2 in ping pong)
  // Each additional point adds 0.05 to the multiplier
  // Example: win by 2 = 1.0, win by 6 = 1.2, win by 10 = 1.4, win by 11 = 1.45
  return 1 + Math.max(0, (pointDifference - 2)) * 0.05
}

/**
 * Calculate expected score (probability of winning)
 */
function expectedScore(playerRating, opponentRating, scale = 400) {
  return 1 / (1 + Math.pow(10, (opponentRating - playerRating) / scale))
}

// ============ Season 3+ rating rules: Glicko (rating + certainty) ============
// Mirrored in src/lib/glicko.ts — keep the two in step.

const GLICKO_FROM_SEASON = 3
const ROOKIE_GAMES = 5 // beating someone with fewer games than this (ever) earns half
const GLICKO_START_RATING = 800
const RD_NEW = 100 // certainty of a player with no games; also the cap
const RD_MIN = 50
const RD_GROWTH_PER_DAY = 125 // RD² added per idle day: 50 grows back to 100 in ~60 days
const RD_SEASON_BUMP = 60 // added (in quadrature) at each season start
const MAX_GAME_CHANGE = 35 // cap on one game's gain or loss, streak bonus included
const GLICKO_Q = Math.log(10) / 400
const DAY_MS = 24 * 60 * 60 * 1000

function inflateRd(rd, idleDays) {
  return Math.min(RD_NEW, Math.sqrt(rd * rd + RD_GROWTH_PER_DAY * Math.max(0, idleDays)))
}

/** One-game Glicko update for one player: rating change and new RD */
function glickoUpdate(rating, rd, oppRating, oppRd, score) {
  const g = 1 / Math.sqrt(1 + (3 * GLICKO_Q * GLICKO_Q * oppRd * oppRd) / (Math.PI * Math.PI))
  const e = 1 / (1 + Math.pow(10, (-g * (rating - oppRating)) / 400))
  const d2 = 1 / (GLICKO_Q * GLICKO_Q * g * g * e * (1 - e))
  const precision = 1 / (rd * rd) + 1 / d2
  return { dr: (GLICKO_Q / precision) * g * (score - e), rd: Math.max(RD_MIN, Math.sqrt(1 / precision)) }
}

/** x1 for a 2-point win up to x2 for 11-0 */
function marginMultiplierV2(winnerScore, loserScore) {
  return 1 + Math.max(0, winnerScore - loserScore - 2) / 9
}

/** Winner breaking a losing run: both sides count more */
function streakBreakerMultiplier(winnerLossStreak) {
  if (winnerLossStreak >= 10) return 1.5
  if (winnerLossStreak >= 5) return 1.25
  return 1
}

/**
 * Rating change for one game. `ctx` describes the moment before it:
 * { seasonNumber, winnerRd, loserRd, winnerStreak (+wins / -losses in a row this season), loserGamesAllTime }
 * Seasons before GLICKO_FROM_SEASON keep the original symmetric Elo formula.
 * From then on each player moves independently by Glicko, then the league's own rules apply:
 * margin x1–x2 and streak-breaker x1.25/x1.5 on both sides, half for beating a new player,
 * and +1 per 5 wins in a row for the winner only.
 */
function computeEloDeltas(winner, loser, winnerScore, loserScore, ctx) {
  if (ctx.seasonNumber < GLICKO_FROM_SEASON) {
    const avgK = (getKFactor(winner.wins + winner.losses) + getKFactor(loser.wins + loser.losses)) / 2
    const delta = Math.round(avgK * getMarginMultiplier(winnerScore, loserScore) * (1 - expectedScore(winner.eloRating, loser.eloRating)))
    return { winnerDelta: delta, loserDelta: -delta }
  }
  const up = glickoUpdate(winner.eloRating, ctx.winnerRd, loser.eloRating, ctx.loserRd, 1)
  const down = glickoUpdate(loser.eloRating, ctx.loserRd, winner.eloRating, ctx.winnerRd, 0)
  const mult = marginMultiplierV2(winnerScore, loserScore) * streakBreakerMultiplier(Math.max(0, -ctx.winnerStreak))
  const rookieFactor = ctx.loserGamesAllTime < ROOKIE_GAMES ? 0.5 : 1
  const streakBonus = Math.floor((Math.max(0, ctx.winnerStreak) + 1) / 5)
  let winnerDelta = Math.min(MAX_GAME_CHANGE, Math.max(1, Math.round(up.dr * mult * rookieFactor)) + streakBonus)
  const loserDelta = Math.max(-MAX_GAME_CHANGE, Math.min(-1, Math.round(down.dr * mult)))
  // Upset: the lower-rated winner never gains less than the favourite loses (rookie half still applies)
  if (winner.eloRating < loser.eloRating) {
    winnerDelta = Math.min(MAX_GAME_CHANGE, Math.max(winnerDelta, Math.round(-loserDelta * rookieFactor)))
  }
  return { winnerDelta, loserDelta }
}

/**
 * Follows every player's certainty (RD), streak and game count through the match history.
 * Before Glicko seasons it runs a shadow Glicko rating just to evolve RD, so regulars
 * enter Season 3 already fairly certain.
 */
class GlickoTracker {
  constructor(players = {}) {
    this.players = players
  }

  state(pid) {
    return this.players[pid] || (this.players[pid] = { rd: RD_NEW, last: null, games: 0, streak: 0, r: GLICKO_START_RATING })
  }

  beginSeason() {
    for (const s of Object.values(this.players)) {
      s.rd = Math.min(RD_NEW, Math.sqrt(s.rd * s.rd + RD_SEASON_BUMP * RD_SEASON_BUMP))
      s.r = GLICKO_START_RATING
      s.streak = 0
    }
  }

  rdAt(pid, time) {
    const s = this.state(pid)
    return s.last === null ? s.rd : inflateRd(s.rd, (time - s.last) / DAY_MS)
  }

  context(seasonNumber, winnerId, loserId, time) {
    return {
      seasonNumber,
      winnerRd: this.rdAt(winnerId, time),
      loserRd: this.rdAt(loserId, time),
      winnerStreak: this.state(winnerId).streak,
      loserGamesAllTime: this.state(loserId).games,
    }
  }

  /** Feed one played match; Glicko seasons use its stored deltas for the rating */
  record(match, seasonNumber) {
    const time = new Date(match.createdAt).getTime()
    const w = this.state(match.winnerId)
    const l = this.state(match.loserId)
    const rdW = this.rdAt(match.winnerId, time)
    const rdL = this.rdAt(match.loserId, time)
    const up = glickoUpdate(w.r, rdW, l.r, rdL, 1)
    const down = glickoUpdate(l.r, rdL, w.r, rdW, 0)
    const glicko = seasonNumber >= GLICKO_FROM_SEASON
    w.r += glicko ? match.winnerEloDelta : up.dr
    l.r += glicko ? match.loserEloDelta : down.dr
    w.rd = up.rd
    l.rd = down.rd
    w.last = l.last = time
    w.games++
    l.games++
    w.streak = w.streak > 0 ? w.streak + 1 : 1
    l.streak = l.streak < 0 ? l.streak - 1 : -1
  }
}

function matchSeasonNumber(m) {
  return m.seasonNumber || 1
}

/** Tracker state at the start of a season, cached in Meta once the seasons before it are closed */
async function trackerAtSeasonStart(seasonNumber) {
  const key = `glicko-start-S${seasonNumber}`
  const cached = await Meta.findOne({ key }).lean()
  if (cached?.value) return new GlickoTracker(JSON.parse(JSON.stringify(cached.value)))

  const tracker = new GlickoTracker()
  const earlier = await Match.find({
    $or: [{ seasonNumber: { $lt: seasonNumber } }, { seasonNumber: { $exists: false } }, { seasonNumber: null }],
  }).sort({ createdAt: 1 }).lean()
  for (let n = 1; n < seasonNumber; n++) {
    if (n > 1) tracker.beginSeason()
    for (const m of earlier) if (matchSeasonNumber(m) === n) tracker.record(m, n)
  }
  if (seasonNumber > 1) tracker.beginSeason()

  const active = await Season.findOne({ isActive: true })
  if (active && active.seasonNumber >= seasonNumber) {
    await Meta.updateOne({ key }, { $set: { value: tracker.players, appliedAt: new Date() } }, { upsert: true })
  }
  return tracker
}

/** Tracker replayed up to (not including) `before` in the given season */
async function trackerBefore(seasonNumber, before, excludeMatchId) {
  const tracker = await trackerAtSeasonStart(seasonNumber)
  const seasonMatches = await Match.find({
    seasonNumber,
    createdAt: { $lt: before },
    ...(excludeMatchId ? { id: { $ne: excludeMatchId } } : {}),
  }).sort({ createdAt: 1 }).lean()
  for (const m of seasonMatches) tracker.record(m, seasonNumber)
  return tracker
}

/** Build computeEloDeltas context for a live save or edit */
async function liveEloContext(seasonNumber, winner, loser, before, excludeMatchId) {
  if (seasonNumber < GLICKO_FROM_SEASON) return { seasonNumber }
  const tracker = await trackerBefore(seasonNumber, before, excludeMatchId)
  return tracker.context(seasonNumber, winner.id, loser.id, new Date(before).getTime())
}

// ============ Data Migration from JSON files ============

async function migrateFromJsonFiles() {
  const usersFile = join(__dirname, 'users.json')
  const matchesFile = join(__dirname, 'matches.json')
  
  // Check if we have existing users in MongoDB
  const existingUsers = await User.countDocuments()
  if (existingUsers > 0) {
    console.log('📦 MongoDB already has data, skipping migration')
    return
  }
  
  // Migrate users
  if (existsSync(usersFile)) {
    try {
      const usersData = JSON.parse(readFileSync(usersFile, 'utf-8'))
      if (usersData.length > 0) {
        await User.insertMany(usersData)
        console.log(`✅ Migrated ${usersData.length} users from users.json`)
      }
    } catch (err) {
      console.error('Error migrating users:', err.message)
    }
  }
  
  // Migrate matches
  if (existsSync(matchesFile)) {
    try {
      const matchesData = JSON.parse(readFileSync(matchesFile, 'utf-8'))
      if (matchesData.length > 0) {
        await Match.insertMany(matchesData)
        console.log(`✅ Migrated ${matchesData.length} matches from matches.json`)
      }
    } catch (err) {
      console.error('Error migrating matches:', err.message)
    }
  }
}

// ============ API Routes ============

// One-time retirements for players who left the company. Recorded in Meta so it
// never re-applies after someone is brought back from their profile.
const metaSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  appliedAt: { type: Date, default: Date.now },
  value: { type: mongoose.Schema.Types.Mixed, default: null },
})
const Meta = mongoose.model('Meta', metaSchema)

const LEFT_COMPANY = { key: 'retire-liav-carlos-s2', firstNames: ['liav', 'carlos'], fromSeason: 2 }
let leftCompanyApplied = false

async function applyLeftCompanyRetirements() {
  if (leftCompanyApplied) return
  if (!(await Meta.findOne({ key: LEFT_COMPANY.key }))) {
    for (const name of LEFT_COMPANY.firstNames) {
      const result = await User.updateMany(
        { displayName: { $regex: new RegExp(`^${name}(\\s|$)`, 'i') }, retiredFromSeason: null },
        { $set: { retiredFromSeason: LEFT_COMPANY.fromSeason } }
      )
      console.log(`👋 Retired ${result.modifiedCount} player(s) named ${name} from Season ${LEFT_COMPANY.fromSeason}`)
    }
    await Meta.create({ key: LEFT_COMPANY.key })
  }
  leftCompanyApplied = true
}

app.use('/api', async (req, res, next) => {
  try { await checkAndEndSeason() } catch (e) { /* non-blocking */ }
  try { await applyLeftCompanyRetirements() } catch (e) { /* non-blocking */ }
  next()
})

// Get all players
app.get('/api/players', async (req, res) => {
  try {
    const players = await User.find().sort({ eloRating: -1 })
    res.json(players)
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch players' })
  }
})

// Add a new player
app.post('/api/players', async (req, res) => {
  const { displayName } = req.body
  
  if (!displayName || !displayName.trim()) {
    return res.status(400).json({ error: 'Player name is required' })
  }

  try {
    // Check for duplicate name (case-insensitive)
    const existing = await User.findOne({ 
      displayName: { $regex: new RegExp(`^${displayName.trim()}$`, 'i') }
    })
    
    if (existing) {
      return res.status(400).json({ error: 'A player with this name already exists' })
    }

    const newPlayer = new User({
      id: generateId(),
      displayName: displayName.trim(),
      eloRating: 800,
      wins: 0,
      losses: 0,
      createdAt: new Date(),
      lastPlayedAt: new Date() // Start fresh, no inactivity penalty
    })

    await newPlayer.save()
    
    // Save initial ELO history entry
    await new EloHistory({
      playerId: newPlayer.id,
      eloRating: 800,
      matchId: null, // Initial rating, no match
      timestamp: new Date()
    }).save()
    
    res.status(201).json(newPlayer)
  } catch (err) {
    res.status(500).json({ error: 'Failed to create player' })
  }
})

// Rename a player
app.patch('/api/players/:id/rename', async (req, res) => {
  const { id } = req.params
  const { displayName } = req.body

  if (!displayName || !displayName.trim()) {
    return res.status(400).json({ error: 'Player name is required' })
  }

  try {
    const player = await User.findOne({ id })
    if (!player) {
      return res.status(404).json({ error: 'Player not found' })
    }

    const existing = await User.findOne({
      displayName: { $regex: new RegExp(`^${displayName.trim()}$`, 'i') },
      id: { $ne: id }
    })
    if (existing) {
      return res.status(400).json({ error: 'A player with this name already exists' })
    }

    player.displayName = displayName.trim()
    await player.save()
    res.json(player)
  } catch (err) {
    res.status(500).json({ error: 'Failed to rename player' })
  }
})

// Retire a player from the live season onward (keeps all history), or bring them back
app.patch('/api/players/:id/retire', async (req, res) => {
  const { id } = req.params
  const { retired } = req.body || {}

  try {
    const player = await User.findOne({ id })
    if (!player) {
      return res.status(404).json({ error: 'Player not found' })
    }

    if (retired) {
      const activeSeason = await Season.findOne({ isActive: true })
      player.retiredFromSeason = activeSeason?.seasonNumber || 1
    } else {
      player.retiredFromSeason = null
    }
    await player.save()
    res.json(player)
  } catch (err) {
    res.status(500).json({ error: 'Failed to update player' })
  }
})

// Delete a player (password protected)
app.delete('/api/players/:id', async (req, res) => {
  const { id } = req.params
  const { password } = req.body || {}

  if (password !== DELETE_PLAYER_PASSWORD) {
    return res.status(403).json({ error: 'Wrong password' })
  }

  try {
    const player = await User.findOne({ id })
    if (!player) {
      return res.status(404).json({ error: 'Player not found' })
    }

    // Find matches involving this player
    const playerMatches = await Match.find({
      $or: [{ playerAId: id }, { playerBId: id }]
    })

    // Revert stats for opponents. W/L are all-time; ELO only for the live
    // season, since ratings reset and older deltas no longer apply.
    const activeSeason = await Season.findOne({ isActive: true })
    const activeSeasonNumber = activeSeason?.seasonNumber || 1
    for (const match of playerMatches) {
      const otherPlayerId = match.playerAId === id ? match.playerBId : match.playerAId
      const inLiveSeason = (match.seasonNumber || 1) === activeSeasonNumber
      const otherWon = match.winnerId === otherPlayerId
      const eloDelta = otherWon ? match.winnerEloDelta : match.loserEloDelta

      await User.updateOne(
        { id: otherPlayerId },
        {
          $inc: {
            ...(inLiveSeason ? { eloRating: -eloDelta } : {}),
            ...(otherWon ? { wins: -1 } : { losses: -1 }),
          }
        }
      )
    }

    // Remove matches involving this player
    await Match.deleteMany({
      $or: [{ playerAId: id }, { playerBId: id }]
    })

    // Remove ELO history for this player and opponents' points from those matches
    await EloHistory.deleteMany({ playerId: id })
    await EloHistory.deleteMany({ matchId: { $in: playerMatches.map(m => m.id) } })

    // Remove the player
    await User.deleteOne({ id })
    
    res.json({ success: true, deletedMatches: playerMatches.length })
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete player' })
  }
})

// Get all matches
app.get('/api/matches', async (req, res) => {
  try {
    const matches = await Match.find().sort({ createdAt: -1 })
    res.json(matches)
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch matches' })
  }
})

// Points each player would get for every possible 11-point result between two players, right now; nothing is saved
app.get('/api/matches/what-if', async (req, res) => {
  const { a, b } = req.query
  if (!a || !b || a === b) return res.status(400).json({ error: 'Pick two different players' })
  try {
    const [playerA, playerB] = await Promise.all([User.findOne({ id: a }), User.findOne({ id: b })])
    if (!playerA || !playerB) return res.status(400).json({ error: 'Invalid player selection' })
    const liveSeason = await Season.findOne({ isActive: true })
    const seasonNumber = liveSeason?.seasonNumber || 1
    const now = new Date()
    const outcomes = async (winner, loser) => {
      const ctx = await liveEloContext(seasonNumber, winner, loser, now, null)
      return Array.from({ length: 10 }, (_, loserScore) => ({ loserScore, ...computeEloDeltas(winner, loser, 11, loserScore, ctx) }))
    }
    const [aWins, bWins] = await Promise.all([outcomes(playerA, playerB), outcomes(playerB, playerA)])
    res.json({ seasonNumber, aWins, bWins })
  } catch (err) {
    res.status(500).json({ error: 'Failed to compute what-if' })
  }
})

// Keep in step with REACTIONS in src/components/match/MatchSocial.tsx
const MATCH_REACTIONS = ['❤️', '🔥', '😂', '🤣', '😮', '🤯', '👏', '💪', '🙏', '😍', '😭', '😡', '🥶', '💀', '🤡', '🐐', '👑', '🏓', '🥯', '👀']
const MAX_COMMENT_LENGTH = 140
const MAX_AUTHOR_LENGTH = 20
const MAX_COMMENTS = 50

app.post('/api/matches/:id/reactions', async (req, res) => {
  const { emoji, delta } = req.body
  if (!MATCH_REACTIONS.includes(emoji) || (delta !== 1 && delta !== -1)) {
    return res.status(400).json({ error: 'Unknown reaction' })
  }
  try {
    const key = `reactions.${emoji}`
    const match = await Match.findOneAndUpdate({ id: req.params.id }, { $inc: { [key]: delta } }, { new: true }).lean()
    if (!match) return res.status(404).json({ error: 'Match not found' })
    if ((match.reactions?.[emoji] ?? 0) <= 0) {
      await Match.updateOne({ id: req.params.id }, { $unset: { [key]: '' } })
      delete match.reactions[emoji]
    }
    res.json({ reactions: match.reactions || {} })
  } catch (err) {
    res.status(500).json({ error: 'Failed to react' })
  }
})

app.post('/api/matches/:id/comments', async (req, res) => {
  const text = String(req.body.text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_COMMENT_LENGTH)
  const author = String(req.body.author || '').replace(/\s+/g, ' ').trim().slice(0, MAX_AUTHOR_LENGTH)
  if (!text) return res.status(400).json({ error: 'Write something first' })
  try {
    const comment = { id: generateId(), author, text, createdAt: new Date() }
    const match = await Match.findOneAndUpdate(
      { id: req.params.id },
      { $push: { comments: { $each: [comment], $slice: -MAX_COMMENTS } } },
      { new: true },
    ).lean()
    if (!match) return res.status(404).json({ error: 'Match not found' })
    res.status(201).json({ comments: match.comments })
  } catch (err) {
    res.status(500).json({ error: 'Failed to add comment' })
  }
})

app.delete('/api/matches/:id/comments/:commentId', async (req, res) => {
  try {
    const match = await Match.findOneAndUpdate(
      { id: req.params.id },
      { $pull: { comments: { id: req.params.commentId } } },
      { new: true },
    ).lean()
    if (!match) return res.status(404).json({ error: 'Match not found' })
    res.json({ comments: match.comments })
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete comment' })
  }
})

// Create a new match
app.post('/api/matches', async (req, res) => {
  const { playerAId, playerBId, playerAScore, playerBScore, matchType, playerALuckyPoints, playerBLuckyPoints } = req.body

  if (!playerAId || !playerBId || playerAScore === undefined || playerBScore === undefined) {
    return res.status(400).json({ error: 'Missing required fields' })
  }

  if (playerAId === playerBId) {
    return res.status(400).json({ error: 'Cannot play against yourself' })
  }

  const luckyA = parseInt(playerALuckyPoints) || 0
  const luckyB = parseInt(playerBLuckyPoints) || 0
  if (luckyA < 0 || luckyB < 0) {
    return res.status(400).json({ error: 'Lucky points cannot be negative' })
  }
  if (luckyA > playerAScore) {
    return res.status(400).json({ error: 'Player A lucky points cannot exceed their score' })
  }
  if (luckyB > playerBScore) {
    return res.status(400).json({ error: 'Player B lucky points cannot exceed their score' })
  }

  try {
    const playerA = await User.findOne({ id: playerAId })
    const playerB = await User.findOne({ id: playerBId })
    
    if (!playerA || !playerB) {
      return res.status(400).json({ error: 'Invalid player selection' })
    }

    const liveSeason = await Season.findOne({ isActive: true })
    const liveSeasonNumber = liveSeason?.seasonNumber || 1
    const retired = [playerA, playerB].find(p => isRetiredIn(p, liveSeasonNumber))
    if (retired) {
      return res.status(400).json({ error: `${retired.displayName} is retired and can't play new matches` })
    }

    // Determine winner and loser
    const winnerId = playerAScore > playerBScore ? playerAId : playerBId
    const loserId = winnerId === playerAId ? playerBId : playerAId
    const winner = winnerId === playerA.id ? playerA : playerB
    const loser = loserId === playerA.id ? playerA : playerB
    const winnerScore = winnerId === playerAId ? playerAScore : playerBScore
    const loserScore = loserId === playerAId ? playerAScore : playerBScore

    const seasonNumber = liveSeasonNumber
    const ctx = await liveEloContext(seasonNumber, winner, loser, new Date(), null)
    const { winnerDelta, loserDelta } = computeEloDeltas(winner, loser, winnerScore, loserScore, ctx)

    // Create match
    const newMatch = new Match({
      id: generateId(),
      playerAId,
      playerBId,
      playerAScore,
      playerBScore,
      winnerId,
      loserId,
      matchType: 11,
      winnerEloDelta: winnerDelta,
      loserEloDelta: loserDelta,
      createdAt: new Date(),
      seasonNumber,
      playerALuckyPoints: luckyA,
      playerBLuckyPoints: luckyB
    })

    await newMatch.save()

    const now = new Date()

    // Update winner stats and lastPlayedAt
    await User.updateOne(
      { id: winnerId },
      { $inc: { eloRating: winnerDelta, wins: 1 }, $set: { lastPlayedAt: now } }
    )
    
    // Update loser stats and lastPlayedAt
    await User.updateOne(
      { id: loserId },
      { $inc: { eloRating: loserDelta, losses: 1 }, $set: { lastPlayedAt: now } }
    )

    // Save ELO history for both players
    const updatedWinner = await User.findOne({ id: winnerId })
    const updatedLoser = await User.findOne({ id: loserId })
    
    await EloHistory.insertMany([
      {
        playerId: winnerId,
        eloRating: updatedWinner.eloRating,
        matchId: newMatch.id,
        timestamp: now
      },
      {
        playerId: loserId,
        eloRating: updatedLoser.eloRating,
        matchId: newMatch.id,
        timestamp: now
      }
    ])

    const players = [winnerId, loserId]
    const recent = await Match.find({ seasonNumber, $or: [{ winnerId: { $in: players } }, { loserId: { $in: players } }] })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean()
    const winsInARow = (pid, list) => {
      let n = 0
      for (const m of list) {
        if (m.winnerId !== pid && m.loserId !== pid) continue
        if (m.winnerId !== pid) break
        n++
      }
      return n
    }
    const winStreak = winsInARow(winnerId, recent)
    const brokenStreak = winsInARow(loserId, recent.filter(m => m.id !== newMatch.id))

    res.status(201).json({
      ...newMatch.toObject(),
      celebration: {
        winnerName: winner.displayName,
        loserName: loser.displayName,
        winnerScore,
        loserScore,
        winnerElo: updatedWinner.eloRating,
        upset: winner.eloRating < loser.eloRating,
        ratingGap: loser.eloRating - winner.eloRating,
        winStreak,
        brokenStreak,
      },
    })
  } catch (err) {
    res.status(500).json({ error: 'Failed to create match' })
  }
})

/**
 * ELO resets when a season ends, so a past-season match's deltas no longer
 * relate to anyone's current rating. Undo/edit/delete on one would corrupt the
 * live season — closed seasons are read-only. Returns an error message or null.
 */
async function closedSeasonError(match) {
  const active = await Season.findOne({ isActive: true })
  const matchSeason = match.seasonNumber || 1
  if (active && matchSeason !== active.seasonNumber) {
    return `Season ${matchSeason} is closed — its matches can't be changed`
  }
  return null
}

// Undo a recent match (no password, 5-minute window)
const UNDO_WINDOW_MS = 5 * 60 * 1000 // 5 minutes

app.post('/api/matches/:id/undo', async (req, res) => {
  const { id } = req.params

  try {
    const match = await Match.findOne({ id })
    if (!match) {
      return res.status(404).json({ error: 'Match not found' })
    }

    // Check if match is within the undo window
    const elapsed = Date.now() - new Date(match.createdAt).getTime()
    if (elapsed > UNDO_WINDOW_MS) {
      return res.status(403).json({ error: 'Undo window has expired (5 minutes)' })
    }
    const closed = await closedSeasonError(match)
    if (closed) return res.status(403).json({ error: closed })

    // Revert ELO and win/loss for winner
    await User.updateOne(
      { id: match.winnerId },
      { $inc: { eloRating: -match.winnerEloDelta, wins: -1 } }
    )

    // Revert ELO and win/loss for loser
    await User.updateOne(
      { id: match.loserId },
      { $inc: { eloRating: -match.loserEloDelta, losses: -1 } }
    )

    // Remove ELO history entries for this match
    await EloHistory.deleteMany({ matchId: id })

    // Remove match
    await Match.deleteOne({ id })

    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to undo match' })
  }
})

// Edit a match (12-hour window) — update scores and/or lucky points, recompute ELO
const EDIT_WINDOW_MS = 12 * 60 * 60 * 1000 // 12 hours

app.put('/api/matches/:id', async (req, res) => {
  const { id } = req.params
  const { playerAScore, playerBScore, playerALuckyPoints, playerBLuckyPoints } = req.body

  if (playerAScore === undefined || playerBScore === undefined) {
    return res.status(400).json({ error: 'Missing required fields' })
  }

  const scoreA = parseInt(playerAScore)
  const scoreB = parseInt(playerBScore)
  if (isNaN(scoreA) || isNaN(scoreB) || scoreA < 0 || scoreB < 0) {
    return res.status(400).json({ error: 'Invalid scores' })
  }
  if (scoreA === scoreB) {
    return res.status(400).json({ error: 'Scores cannot be tied' })
  }

  const luckyA = parseInt(playerALuckyPoints) || 0
  const luckyB = parseInt(playerBLuckyPoints) || 0
  if (luckyA < 0 || luckyB < 0) {
    return res.status(400).json({ error: 'Lucky points cannot be negative' })
  }
  if (luckyA > scoreA) {
    return res.status(400).json({ error: 'Player A lucky points cannot exceed their score' })
  }
  if (luckyB > scoreB) {
    return res.status(400).json({ error: 'Player B lucky points cannot exceed their score' })
  }

  try {
    const match = await Match.findOne({ id })
    if (!match) {
      return res.status(404).json({ error: 'Match not found' })
    }

    // Check edit window
    const elapsed = Date.now() - new Date(match.createdAt).getTime()
    if (elapsed > EDIT_WINDOW_MS) {
      return res.status(403).json({ error: 'Edit window has expired (12 hours)' })
    }
    const closed = await closedSeasonError(match)
    if (closed) return res.status(403).json({ error: closed })

    // Revert the old match effect on both players
    await User.updateOne(
      { id: match.winnerId },
      { $inc: { eloRating: -match.winnerEloDelta, wins: -1 } }
    )
    await User.updateOne(
      { id: match.loserId },
      { $inc: { eloRating: -match.loserEloDelta, losses: -1 } }
    )

    // Fetch players in their reverted (pre-match) state
    const playerA = await User.findOne({ id: match.playerAId })
    const playerB = await User.findOne({ id: match.playerBId })
    if (!playerA || !playerB) {
      return res.status(400).json({ error: 'Players not found' })
    }

    // Determine new winner/loser from edited scores
    const winnerId = scoreA > scoreB ? match.playerAId : match.playerBId
    const loserId = winnerId === match.playerAId ? match.playerBId : match.playerAId
    const winner = winnerId === playerA.id ? playerA : playerB
    const loser = loserId === playerA.id ? playerA : playerB
    const winnerScore = winnerId === match.playerAId ? scoreA : scoreB
    const loserScore = loserId === match.playerAId ? scoreA : scoreB

    // Recompute ELO deltas as of when the match was played
    const ctx = await liveEloContext(match.seasonNumber || 1, winner, loser, match.createdAt, match.id)
    const { winnerDelta, loserDelta } = computeEloDeltas(winner, loser, winnerScore, loserScore, ctx)

    // Apply the new match effect
    await User.updateOne(
      { id: winnerId },
      { $inc: { eloRating: winnerDelta, wins: 1 } }
    )
    await User.updateOne(
      { id: loserId },
      { $inc: { eloRating: loserDelta, losses: 1 } }
    )

    // Update the match document (keep original createdAt)
    match.playerAScore = scoreA
    match.playerBScore = scoreB
    match.winnerId = winnerId
    match.loserId = loserId
    match.winnerEloDelta = winnerDelta
    match.loserEloDelta = loserDelta
    match.playerALuckyPoints = luckyA
    match.playerBLuckyPoints = luckyB
    await match.save()

    // Refresh ELO history entries for this match with the new post-match ratings
    const updatedWinner = await User.findOne({ id: winnerId })
    const updatedLoser = await User.findOne({ id: loserId })
    await EloHistory.deleteMany({ matchId: id })
    await EloHistory.insertMany([
      { playerId: winnerId, eloRating: updatedWinner.eloRating, matchId: id, timestamp: match.createdAt },
      { playerId: loserId, eloRating: updatedLoser.eloRating, matchId: id, timestamp: match.createdAt }
    ])

    res.json(match)
  } catch (err) {
    res.status(500).json({ error: 'Failed to edit match' })
  }
})

// Delete a match
app.delete('/api/matches/:id', async (req, res) => {
  const { id } = req.params

  try {
    const match = await Match.findOne({ id })
    if (!match) {
      return res.status(404).json({ error: 'Match not found' })
    }
    const closed = await closedSeasonError(match)
    if (closed) return res.status(403).json({ error: closed })

    // Revert ELO and win/loss for winner
    await User.updateOne(
      { id: match.winnerId },
      { $inc: { eloRating: -match.winnerEloDelta, wins: -1 } }
    )
    
    // Revert ELO and win/loss for loser
    await User.updateOne(
      { id: match.loserId },
      { $inc: { eloRating: -match.loserEloDelta, losses: -1 } }
    )

    // Remove match and its graph points
    await EloHistory.deleteMany({ matchId: id })
    await Match.deleteOne({ id })

    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete match' })
  }
})

// Get ELO history for all players (or specific players)
app.get('/api/elo-history', async (req, res) => {
  try {
    const { playerIds } = req.query
    
    let query = {}
    if (playerIds) {
      // If specific players requested, filter by their IDs
      const ids = playerIds.split(',')
      query = { playerId: { $in: ids } }
    }
    
    const history = await EloHistory.find(query).sort({ timestamp: 1 })
    res.json(history)
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch ELO history' })
  }
})

// ============ Season Routes ============

// Get all seasons
app.get('/api/seasons', async (req, res) => {
  try {
    const seasons = await Season.find().sort({ seasonNumber: -1 })
    res.json(seasons)
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch seasons' })
  }
})

// Get current active season
app.get('/api/seasons/current', async (req, res) => {
  try {
    const season = await Season.findOne({ isActive: true })
    if (!season) {
      return res.status(404).json({ error: 'No active season found' })
    }
    res.json(season)
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch current season' })
  }
})

// End current season and start a new one (admin password protected)
app.post('/api/seasons/end', async (req, res) => {
  const { password } = req.body || {}

  if (password !== ADMIN_PASSWORD) {
    return res.status(403).json({ error: 'Invalid password' })
  }

  try {
    const currentSeason = await Season.findOne({ isActive: true })
    if (!currentSeason) {
      return res.status(400).json({ error: 'No active season to end' })
    }

    const players = (await User.find()).filter(p => !isRetiredIn(p, currentSeason.seasonNumber))
    const seasonMatches = await Match.find({ seasonNumber: currentSeason.seasonNumber })

    // Build per-player season stats from matches in this season
    const seasonStats = {}
    for (const p of players) {
      seasonStats[p.id] = { wins: 0, losses: 0 }
    }
    for (const m of seasonMatches) {
      if (seasonStats[m.winnerId]) seasonStats[m.winnerId].wins++
      if (seasonStats[m.loserId]) seasonStats[m.loserId].losses++
    }

    // Final standings snapshot; champion = top established player (5+ season games)
    const finalStandings = sortStandings(
      players.map(p => ({
        playerId: p.id,
        displayName: p.displayName,
        eloRating: p.eloRating,
        wins: seasonStats[p.id]?.wins || 0,
        losses: seasonStats[p.id]?.losses || 0
      })),
      seasonMatches
    )
    const champion = sortStandings(finalStandings.filter(s => s.wins + s.losses >= 5), seasonMatches)[0]
    const winner = champion ? { id: champion.playerId, displayName: champion.displayName } : null

    // End current season
    currentSeason.isActive = false
    currentSeason.endedAt = new Date()
    currentSeason.winnerId = winner?.id || null
    currentSeason.winnerName = winner?.displayName || null
    currentSeason.finalStandings = finalStandings
    await currentSeason.save()

    // Award badge to winner
    if (winner) {
      await User.updateOne(
        { id: winner.id },
        { $addToSet: { seasonWins: currentSeason.seasonNumber } }
      )
    }

    // Reset all ELO to 800, keep wins/losses/games (all-time stats persist)
    await User.updateMany({}, { $set: { eloRating: 800 } })

    // Create new season
    const newSeasonNumber = currentSeason.seasonNumber + 1
    const newSeason = new Season({
      seasonNumber: newSeasonNumber,
      startedAt: new Date(),
      endsAt: SEASON_END_DATES[newSeasonNumber] || null,
      isActive: true
    })
    await newSeason.save()

    // Add fresh ELO history entries for the new season start
    const now = new Date()
    const freshHistoryEntries = players.map(p => ({
      playerId: p.id,
      eloRating: 800,
      matchId: null,
      timestamp: now
    }))
    if (freshHistoryEntries.length > 0) {
      await EloHistory.insertMany(freshHistoryEntries)
    }

    res.json({
      success: true,
      endedSeason: currentSeason.seasonNumber,
      newSeason: newSeasonNumber,
      winner: winner ? { id: winner.id, displayName: winner.displayName } : null
    })
  } catch (err) {
    console.error('Error ending season:', err.message)
    res.status(500).json({ error: 'Failed to end season' })
  }
})

// ============ Room Session Endpoints ============

// Rooms inactive for longer than this are auto-closed
const ROOM_MAX_AGE_MS = 2 * 60 * 60 * 1000 // 2 hours

// Get the active room (auto-closing any that have been idle too long)
app.get('/api/room', async (req, res) => {
  try {
    const cutoff = new Date(Date.now() - ROOM_MAX_AGE_MS)
    // Auto-close stale rooms that haven't been updated in over 2 hours
    await Room.updateMany(
      { phase: { $ne: 'ended' }, updatedAt: { $lt: cutoff } },
      { phase: 'ended' }
    )
    const room = await Room.findOne({ phase: { $ne: 'ended' }, updatedAt: { $gte: cutoff } }).sort({ updatedAt: -1 })
    res.json(room || null)
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch room' })
  }
})

// Save/update the active room (upsert — only one room at a time)
app.put('/api/room', async (req, res) => {
  try {
    if (req.body.phase === 'ended') {
      // End ALL active rooms
      await Room.updateMany(
        { phase: { $ne: 'ended' } },
        { phase: 'ended', updatedAt: new Date() }
      )
      return res.json({ phase: 'ended' })
    }
    const room = await Room.findOneAndUpdate(
      { phase: { $ne: 'ended' } },
      { ...req.body, updatedAt: new Date() },
      { new: true, upsert: true }
    )
    res.json(room)
  } catch (err) {
    res.status(500).json({ error: 'Failed to save room' })
  }
})

// End all active rooms
app.delete('/api/room', async (req, res) => {
  try {
    await Room.updateMany(
      { phase: { $ne: 'ended' } },
      { phase: 'ended', updatedAt: new Date() }
    )
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to end rooms' })
  }
})

// ============ Cup Endpoints ============

const ROAST_MAX_LENGTH = 140

app.get('/api/roasts', async (req, res) => {
  try {
    const roasts = await Roast.find().sort({ createdAt: -1 }).limit(500).lean()
    res.json(roasts.map(roastJson))
  } catch {
    res.status(500).json({ error: 'Failed to load roasts' })
  }
})

app.post('/api/roasts', async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.replace(/\s+/g, ' ').trim() : ''
  if (!text) return res.status(400).json({ error: 'Write something first' })
  if (text.length > ROAST_MAX_LENGTH) return res.status(400).json({ error: `Keep it under ${ROAST_MAX_LENGTH} characters` })
  const speaker = ROAST_SPEAKERS.includes(req.body?.speaker) ? req.body.speaker : 'any'
  try {
    if (await Roast.exists({ text })) return res.status(409).json({ error: 'That one is already in the Burn Book' })
    const roast = await Roast.create({ id: generateId(), text, speaker })
    res.status(201).json(roastJson(roast))
  } catch {
    res.status(500).json({ error: 'Failed to save roast' })
  }
})

app.patch('/api/roasts/:id', async (req, res) => {
  const { speaker } = req.body || {}
  if (!ROAST_SPEAKERS.includes(speaker)) return res.status(400).json({ error: 'Speaker must be winner, loser or any' })
  try {
    const roast = await Roast.findOneAndUpdate({ id: req.params.id }, { $set: { speaker } }, { new: true }).lean()
    if (!roast) return res.status(404).json({ error: 'Roast not found' })
    res.json(roastJson(roast))
  } catch {
    res.status(500).json({ error: 'Failed to update roast' })
  }
})

app.post('/api/roasts/:id/fire', async (req, res) => {
  const { delta } = req.body || {}
  if (delta !== 1 && delta !== -1) return res.status(400).json({ error: 'delta must be 1 or -1' })
  try {
    const season = await Season.findOne({ isActive: true })
    if (!season) return res.status(400).json({ error: 'No active season' })
    const key = `fires.${season.seasonNumber}`
    const roast = await Roast.findOneAndUpdate({ id: req.params.id }, { $inc: { [key]: delta } }, { new: true }).lean()
    if (!roast) return res.status(404).json({ error: 'Roast not found' })
    if ((roast.fires?.[season.seasonNumber] ?? 0) <= 0) {
      await Roast.updateOne({ id: req.params.id }, { $unset: { [key]: '' } })
      delete roast.fires[season.seasonNumber]
    }
    res.json(roastJson(roast))
  } catch {
    res.status(500).json({ error: 'Failed to vote' })
  }
})

app.delete('/api/roasts/:id', async (req, res) => {
  try {
    const { deletedCount } = await Roast.deleteOne({ id: req.params.id })
    if (!deletedCount) return res.status(404).json({ error: 'Roast not found' })
    res.json({ ok: true })
  } catch {
    res.status(500).json({ error: 'Failed to delete roast' })
  }
})

const CUP_STATUSES = ['active', 'paused', 'completed', 'cancelled']
const CUP_KEY_RE = /^\d+-\d+-\d+$/

function cupJson(cup) {
  const obj = cup.toObject ? cup.toObject() : cup
  delete obj._id
  delete obj.__v
  return obj
}

// NVIDIA share price (Yahoo Finance daily closes), cached per instance
const STOCK_TTL_MS = 10 * 60 * 1000
let nvdaCache = null

app.get('/api/stock/nvda', async (req, res) => {
  if (nvdaCache && Date.now() - nvdaCache.at < STOCK_TTL_MS) return res.json(nvdaCache.data)
  for (const host of ['query1', 'query2']) {
    try {
      const r = await fetch(`https://${host}.finance.yahoo.com/v8/finance/chart/NVDA?range=2y&interval=1d`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
      })
      if (!r.ok) continue
      const result = (await r.json())?.chart?.result?.[0]
      const closes = result?.indicators?.quote?.[0]?.close
      if (!result?.timestamp || !closes) continue
      const points = result.timestamp
        .map((t, i) => ({ t: t * 1000, c: closes[i] == null ? null : Math.round(closes[i] * 100) / 100 }))
        .filter(p => p.c !== null)
      const price = result.meta.regularMarketPrice ?? points[points.length - 1]?.c
      const prev = points.length >= 2 ? points[points.length - 2].c : price
      const data = { price, previousClose: prev, updatedAt: Date.now(), points }
      nvdaCache = { at: Date.now(), data }
      return res.json(data)
    } catch { /* try the next host */ }
  }
  if (nvdaCache) return res.json(nvdaCache.data)
  res.status(502).json({ error: 'Stock price unavailable' })
})

app.get('/api/cups', async (req, res) => {
  try {
    const cups = await Cup.find().sort({ createdAt: -1 }).limit(30)
    res.json(cups.map(cupJson))
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch cups' })
  }
})

app.post('/api/cups', async (req, res) => {
  const { name, seedIds, slots, placementMatches } = req.body
  if (!Array.isArray(slots) || slots.length < 2 || (slots.length & (slots.length - 1)) !== 0) {
    return res.status(400).json({ error: 'Invalid bracket' })
  }
  const playerIds = slots.filter(Boolean)
  if (playerIds.length < 3 || new Set(playerIds).size !== playerIds.length) {
    return res.status(400).json({ error: 'A cup needs at least 3 different players' })
  }
  try {
    const open = await Cup.findOne({ status: { $in: ['active', 'paused'] } })
    if (open) return res.status(409).json({ error: 'Another cup is still open — finish or cancel it first' })
    const known = await User.countDocuments({ id: { $in: playerIds } })
    if (known !== playerIds.length) return res.status(400).json({ error: 'Unknown player in bracket' })
    const season = await Season.findOne({ isActive: true })
    const cup = await Cup.create({
      id: generateId(),
      name: String(name || '').trim().slice(0, 60) || 'Cup',
      seasonNumber: season ? season.seasonNumber : null,
      seedIds: Array.isArray(seedIds) ? seedIds.slice(0, 4) : [],
      slots: slots.map(s => s || null),
      placementMatches: !!placementMatches,
      results: {},
    })
    res.json(cupJson(cup))
  } catch (err) {
    res.status(500).json({ error: 'Failed to create cup' })
  }
})

app.patch('/api/cups/:id', async (req, res) => {
  const { status } = req.body
  if (!CUP_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' })
  try {
    const cup = await Cup.findOneAndUpdate(
      { id: req.params.id, status: { $in: ['active', 'paused'] } },
      { status, updatedAt: new Date() },
      { new: true }
    )
    if (!cup) return res.status(404).json({ error: 'Cup not found or already closed' })
    res.json(cupJson(cup))
  } catch (err) {
    res.status(500).json({ error: 'Failed to update cup' })
  }
})

// Record a bracket result; refuses if the slot was already scored (e.g. from another device)
// Turn placement (consolation) games on for a running cup; the main bracket and its results are untouched
app.put('/api/cups/:id/placement', async (req, res) => {
  if (req.body?.placementMatches !== true) return res.status(400).json({ error: 'Placement games can only be turned on' })
  try {
    const cup = await Cup.findOneAndUpdate(
      { id: req.params.id, status: { $in: ['active', 'paused'] } },
      { $set: { placementMatches: true, updatedAt: new Date() } },
      { new: true }
    )
    if (!cup) return res.status(404).json({ error: 'Cup not found or already closed' })
    res.json(cupJson(cup))
  } catch (err) {
    res.status(500).json({ error: 'Failed to update cup' })
  }
})

// Change which games are played first; the bracket and results are untouched
app.put('/api/cups/:id/order', async (req, res) => {
  const { order } = req.body
  if (!Array.isArray(order) || order.length > 128 || !order.every(k => typeof k === 'string' && CUP_KEY_RE.test(k))) {
    return res.status(400).json({ error: 'Invalid order' })
  }
  try {
    const cup = await Cup.findOneAndUpdate(
      { id: req.params.id, status: { $in: ['active', 'paused'] } },
      { $set: { order: [...new Set(order)], updatedAt: new Date() } },
      { new: true }
    )
    if (!cup) return res.status(404).json({ error: 'Cup not found or already closed' })
    res.json(cupJson(cup))
  } catch (err) {
    res.status(500).json({ error: 'Failed to reorder games' })
  }
})

app.post('/api/cups/:id/results', async (req, res) => {
  const { key, matchId, winnerId, loserId, winnerScore, loserScore } = req.body
  if (!CUP_KEY_RE.test(key || '') || !matchId || !winnerId || !loserId) {
    return res.status(400).json({ error: 'Invalid result' })
  }
  try {
    const cup = await Cup.findOneAndUpdate(
      { id: req.params.id, status: 'active', [`results.${key}`]: { $exists: false } },
      {
        $set: {
          [`results.${key}`]: { matchId, winnerId, loserId, winnerScore, loserScore, at: new Date() },
          updatedAt: new Date(),
        },
      },
      { new: true }
    )
    if (!cup) return res.status(409).json({ error: 'This cup game was already scored, or the cup is not running' })
    res.json(cupJson(cup))
  } catch (err) {
    res.status(500).json({ error: 'Failed to save cup result' })
  }
})

app.delete('/api/cups/:id/results/:key', async (req, res) => {
  const { key } = req.params
  if (!CUP_KEY_RE.test(key)) return res.status(400).json({ error: 'Invalid key' })
  try {
    const cup = await Cup.findOneAndUpdate(
      { id: req.params.id, status: { $in: ['active', 'paused', 'completed'] } },
      { $unset: { [`results.${key}`]: '' }, $set: { status: 'active', updatedAt: new Date() } },
      { new: true }
    )
    if (!cup) return res.status(404).json({ error: 'Cup not found' })
    res.json(cupJson(cup))
  } catch (err) {
    res.status(500).json({ error: 'Failed to undo cup result' })
  }
})

// Health check
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected'
  })
})

// List ELO backups
app.get('/api/backups', async (req, res) => {
  try {
    const backups = await EloBackup.find()
      .select('backupId createdAt')
      .sort({ createdAt: -1 })
    res.json(backups)
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch backups' })
  }
})

// Restore from a backup (password protected)
app.post('/api/backups/:backupId/restore', async (req, res) => {
  const { backupId } = req.params
  const { password } = req.body || {}
  
  if (password !== ADMIN_PASSWORD) {
    return res.status(403).json({ error: 'Invalid password' })
  }
  
  try {
    const success = await restoreEloBackup(backupId)
    
    if (success) {
      // Also rebuild ELO history after restore
      await EloHistory.deleteMany({})
      
      const players = await User.find()
      const matches = await Match.find().sort({ createdAt: 1 })
      
      const playerElos = {}
      const historyEntries = []
      
      for (const player of players) {
        playerElos[player.id] = 800
        historyEntries.push({
          playerId: player.id,
          eloRating: 800,
          matchId: null,
          timestamp: player.createdAt || new Date('2024-01-01')
        })
      }
      
      for (const match of matches) {
        if (playerElos[match.winnerId] !== undefined) {
          playerElos[match.winnerId] += match.winnerEloDelta
          historyEntries.push({
            playerId: match.winnerId,
            eloRating: playerElos[match.winnerId],
            matchId: match.id,
            timestamp: match.createdAt
          })
        }
        if (playerElos[match.loserId] !== undefined) {
          playerElos[match.loserId] += match.loserEloDelta
          historyEntries.push({
            playerId: match.loserId,
            eloRating: playerElos[match.loserId],
            matchId: match.id,
            timestamp: match.createdAt
          })
        }
      }
      
      await EloHistory.insertMany(historyEntries)
      
      res.json({ success: true, message: 'ELO restored from backup' })
    } else {
      res.status(404).json({ error: 'Backup not found' })
    }
  } catch (err) {
    res.status(500).json({ error: 'Failed to restore backup' })
  }
})

// SPA catch-all only when running standalone (not on Vercel)
if (process.env.NODE_ENV === 'production' && !process.env.VERCEL) {
  app.use(express.static(join(__dirname, '../dist')))
  app.get('*', (req, res) => {
    res.sendFile(join(__dirname, '../dist/index.html'))
  })
}

// ============ ELO Backup Schema ============

const eloBackupSchema = new mongoose.Schema({
  backupId: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
  players: [{
    id: String,
    displayName: String,
    eloRating: Number,
    wins: Number,
    losses: Number,
    lastPlayedAt: Date
  }],
  matchDeltas: [{
    matchId: String,
    winnerEloDelta: Number,
    loserEloDelta: Number
  }]
})

const EloBackup = mongoose.model('EloBackup', eloBackupSchema)

// ============ ELO Recalculation ============

/**
 * Create a backup of current ELO state before recalculation
 */
async function createEloBackup() {
  try {
    const backupId = `backup_${Date.now()}`
    
    // Get all current player states
    const players = await User.find()
    const playerBackups = players.map(p => ({
      id: p.id,
      displayName: p.displayName,
      eloRating: p.eloRating,
      wins: p.wins,
      losses: p.losses,
      lastPlayedAt: p.lastPlayedAt
    }))
    
    // Get all match deltas
    const matches = await Match.find()
    const matchDeltas = matches.map(m => ({
      matchId: m.id,
      winnerEloDelta: m.winnerEloDelta,
      loserEloDelta: m.loserEloDelta
    }))
    
    // Save backup
    const backup = new EloBackup({
      backupId,
      createdAt: new Date(),
      players: playerBackups,
      matchDeltas: matchDeltas
    })
    
    await backup.save()
    console.log(`💾 Created ELO backup: ${backupId}`)
    
    return backupId
  } catch (err) {
    console.error('Error creating backup:', err.message)
    return null
  }
}

/**
 * Restore ELO from a backup
 */
async function restoreEloBackup(backupId) {
  try {
    const backup = await EloBackup.findOne({ backupId })
    
    if (!backup) {
      console.error(`Backup not found: ${backupId}`)
      return false
    }
    
    console.log(`🔄 Restoring ELO from backup: ${backupId}`)
    
    // Restore player states
    for (const player of backup.players) {
      await User.updateOne(
        { id: player.id },
        {
          eloRating: player.eloRating,
          wins: player.wins,
          losses: player.losses,
          lastPlayedAt: player.lastPlayedAt
        }
      )
    }
    
    // Restore match deltas
    for (const match of backup.matchDeltas) {
      await Match.updateOne(
        { id: match.matchId },
        {
          winnerEloDelta: match.winnerEloDelta,
          loserEloDelta: match.loserEloDelta
        }
      )
    }
    
    console.log(`✅ Restored ${backup.players.length} players from backup`)
    return true
  } catch (err) {
    console.error('Error restoring backup:', err.message)
    return false
  }
}

/**
 * Completely recalculate all ELO ratings from scratch.
 * Season-aware: replays matches grouped by season, resetting ELO to 800 at each
 * season boundary. All-time wins/losses accumulate across seasons.
 */
async function recalculateAllElo() {
  try {
    const backupId = await createEloBackup()
    if (backupId) {
      console.log(`💾 Backup created. To restore, use backupId: ${backupId}`)
    }
    
    console.log('🔄 Recalculating all ELO ratings from scratch...')
    
    const players = await User.find()
    const allMatches = await Match.find().sort({ createdAt: 1 })
    const seasons = await Season.find().sort({ seasonNumber: 1 })
    
    if (allMatches.length === 0) {
      console.log('📊 No matches to recalculate')
      return
    }
    
    await EloHistory.deleteMany({})
    
    const playerState = {}
    const historyEntries = []
    const tracker = new GlickoTracker()
    await Meta.deleteMany({ key: /^glicko-start-S/ })
    
    for (const player of players) {
      playerState[player.id] = {
        eloRating: 800,
        wins: 0,
        losses: 0,
        lastPlayedAt: player.createdAt || new Date()
      }
      
      historyEntries.push({
        playerId: player.id,
        eloRating: 800,
        matchId: null,
        timestamp: player.createdAt || new Date('2024-01-01')
      })
    }

    // Replay season by season: ratings reset to 800 at each boundary, W/L accumulate.
    // Seasons with no matches still count, so a fresh season starts everyone at 800.
    const seasonNumbers = [...new Set([
      ...allMatches.map(m => m.seasonNumber || 1),
      ...seasons.map(s => s.seasonNumber),
    ])].sort((a, b) => a - b)

    for (const [seasonIdx, seasonNum] of seasonNumbers.entries()) {
      const seasonObj = seasons.find(s => s.seasonNumber === seasonNum)
      if (seasonIdx > 0) {
        const resetTimestamp = seasonObj?.startedAt || new Date()
        for (const pid of Object.keys(playerState)) {
          playerState[pid].eloRating = 800
          historyEntries.push({ playerId: pid, eloRating: 800, matchId: null, timestamp: resetTimestamp })
        }
      }

      const seasonMatches = allMatches.filter(m => (m.seasonNumber || 1) === seasonNum)
      const seasonRecord = {}
      if (seasonIdx > 0) tracker.beginSeason()
      for (const match of seasonMatches) {
        await replayMatch(match, playerState, historyEntries, seasonNum, tracker)
        for (const [pid, key] of [[match.winnerId, 'wins'], [match.loserId, 'losses']]) {
          seasonRecord[pid] = seasonRecord[pid] || { wins: 0, losses: 0 }
          seasonRecord[pid][key]++
        }
      }

      if (seasonObj && !seasonObj.isActive) {
        await rewriteFinalStandings(seasonObj, players, playerState, seasonRecord, seasonMatches)
      }
    }
    
    for (const playerId of Object.keys(playerState)) {
      const state = playerState[playerId]
      await User.updateOne(
        { id: playerId },
        {
          eloRating: state.eloRating,
          wins: state.wins,
          losses: state.losses,
          lastPlayedAt: state.lastPlayedAt
        }
      )
    }
    
    if (historyEntries.length > 0) {
      await EloHistory.insertMany(historyEntries)
    }
    
    console.log(`✅ Recalculated ELO for ${players.length} players from ${allMatches.length} matches across ${seasonNumbers.length} season(s)`)
    console.log(`📈 Created ${historyEntries.length} ELO history entries`)
    
  } catch (err) {
    console.error('Error recalculating ELO:', err.message)
  }
}

/** Apply one match to the replay state, persisting its recomputed deltas. */
async function replayMatch(match, playerState, historyEntries, seasonNumber, tracker) {
  const winnerId = match.winnerId
  const loserId = match.loserId
  if (!playerState[winnerId] || !playerState[loserId]) return

  const winner = playerState[winnerId]
  const loser = playerState[loserId]

  const winnerScore = match.playerAId === winnerId ? match.playerAScore : match.playerBScore
  const loserScore = match.playerAId === loserId ? match.playerAScore : match.playerBScore

  const ctx = tracker.context(seasonNumber, winnerId, loserId, new Date(match.createdAt).getTime())
  const { winnerDelta, loserDelta } = computeEloDeltas(winner, loser, winnerScore, loserScore, ctx)
  tracker.record({ ...match.toObject?.() ?? match, winnerEloDelta: winnerDelta, loserEloDelta: loserDelta }, seasonNumber)

  winner.eloRating += winnerDelta
  winner.wins += 1
  winner.lastPlayedAt = match.createdAt

  loser.eloRating += loserDelta
  loser.losses += 1
  loser.lastPlayedAt = match.createdAt

  await Match.updateOne(
    { id: match.id },
    { winnerEloDelta: winnerDelta, loserEloDelta: loserDelta }
  )

  historyEntries.push(
    { playerId: winnerId, eloRating: winner.eloRating, matchId: match.id, timestamp: match.createdAt },
    { playerId: loserId, eloRating: loser.eloRating, matchId: match.id, timestamp: match.createdAt },
  )
}

/**
 * After replaying a closed season, store the recomputed closing ratings and
 * re-derive its champion with the same 5-game rule used when seasons end.
 */
async function rewriteFinalStandings(seasonObj, players, playerState, seasonRecord, seasonMatches) {
  const finalStandings = sortStandings(
    players
      .filter(p => playerState[p.id] && !isRetiredIn(p, seasonObj.seasonNumber))
      .map(p => ({
        playerId: p.id,
        displayName: p.displayName,
        eloRating: playerState[p.id].eloRating,
        wins: seasonRecord[p.id]?.wins || 0,
        losses: seasonRecord[p.id]?.losses || 0,
      })),
    seasonMatches
  )

  const champion = sortStandings(finalStandings.filter(s => s.wins + s.losses >= 5), seasonMatches)[0] || null
  const previousWinnerId = seasonObj.winnerId

  seasonObj.finalStandings = finalStandings
  seasonObj.winnerId = champion?.playerId || null
  seasonObj.winnerName = champion?.displayName || null
  await seasonObj.save()

  if (previousWinnerId !== seasonObj.winnerId) {
    if (previousWinnerId) {
      await User.updateOne({ id: previousWinnerId }, { $pull: { seasonWins: seasonObj.seasonNumber } })
    }
    if (seasonObj.winnerId) {
      await User.updateOne({ id: seasonObj.winnerId }, { $addToSet: { seasonWins: seasonObj.seasonNumber } })
    }
  }
}

// ============ Admin: Manual Recalculation Endpoint ============

app.post('/api/admin/recalculate', async (req, res) => {
  const { password } = req.body || {}
  if (password !== ADMIN_PASSWORD) {
    return res.status(403).json({ error: 'Invalid password' })
  }
  try {
    await recalculateAllElo()
    const players = await User.find().sort({ eloRating: -1 })
    res.json({ success: true, players: players.length })
  } catch (err) {
    res.status(500).json({ error: 'Recalculation failed: ' + err.message })
  }
})

// ============ Start Server (standalone only) ============

async function ensureSeasonExists() {
  const activeSeason = await Season.findOne({ isActive: true })
  if (!activeSeason) {
    const lastSeason = await Season.findOne().sort({ seasonNumber: -1 })
    const nextNumber = lastSeason ? lastSeason.seasonNumber + 1 : 1
    const endsAt = SEASON_END_DATES[nextNumber] || null
    await new Season({ seasonNumber: nextNumber, startedAt: new Date(), endsAt, isActive: true }).save()
    console.log(`🏆 Created Season ${nextNumber}`)
    if (!lastSeason) {
      await Match.updateMany({ seasonNumber: { $exists: false } }, { $set: { seasonNumber: 1 } })
    }
  } else if (SEASON_END_DATES[activeSeason.seasonNumber]) {
    // Keep the active season's end date in sync with the configured schedule
    const configured = SEASON_END_DATES[activeSeason.seasonNumber]
    if (!activeSeason.endsAt || new Date(activeSeason.endsAt).getTime() !== configured.getTime()) {
      activeSeason.endsAt = configured
      await activeSeason.save()
    }
  }
}

// Only start the server when running directly (not imported by Vercel)
const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url).includes(process.argv[1].replace(/\\/g, '/').split('/').pop())

if (isDirectRun) {
  ;(async () => {
    try {
      console.log('🔌 Connecting to MongoDB...')
      await connectDB()
      console.log('✅ Connected to MongoDB')
      await migrateFromJsonFiles()
      await ensureSeasonExists()

      app.listen(PORT, () => {
        console.log(`🏓 Ping Pong server running on port ${PORT}`)
      })
    } catch (err) {
      console.error('❌ Failed to start server:', err.message)
      process.exit(1)
    }
  })()
}

export default app
