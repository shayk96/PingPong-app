import { PODIUM_MEDALS, type PodiumRank, type SeasonMedal } from '../../lib/seasons'

const TONE: Record<PodiumRank, string> = {
  1: 'bg-yellow-500/15 border-yellow-500/40 text-yellow-300',
  2: 'bg-gray-300/10 border-gray-300/35 text-gray-200',
  3: 'bg-amber-700/20 border-amber-600/40 text-amber-400',
}

const PLACE: Record<PodiumRank, string> = { 1: 'Champion', 2: '2nd place', 3: '3rd place' }

interface SeasonBadgePillProps {
  medal: SeasonMedal
  /** Compact form for dense rows: icon (and ×N) only */
  compact?: boolean
}

export function SeasonBadgePill({ medal, compact = false }: SeasonBadgePillProps) {
  const count = medal.seasonNumbers.length
  const seasons = `Season${count > 1 ? 's' : ''} ${medal.seasonNumbers.join(', ')}`
  return (
    <span
      title={`${PLACE[medal.rank]} · ${seasons}`}
      className={`inline-flex items-center gap-0.5 rounded-md border font-bold leading-none ${TONE[medal.rank]} ${
        compact ? 'px-1 py-0.5 text-[10px]' : 'px-2 py-1 text-xs'
      }`}
    >
      <span className={compact ? 'text-[11px]' : 'text-sm'}>{PODIUM_MEDALS[medal.rank]}</span>
      {compact ? count > 1 && `×${count}` : `${count > 1 ? `${count}× ` : ''}${PLACE[medal.rank]} · ${seasons}`}
    </span>
  )
}

/** A player's podium finishes, best place first */
export function SeasonMedals({ medals, compact = false }: { medals: SeasonMedal[] | undefined; compact?: boolean }) {
  if (!medals?.length) return null
  return (
    <>
      {medals.map(m => <SeasonBadgePill key={m.rank} medal={m} compact={compact} />)}
    </>
  )
}
