import { fireRoast, type Roast } from './api'

const key = (roastId: string) => `pingpong:burn-fired:${roastId}`

/** Whether this device already gave the burn a 🔥 */
export function hasFired(roastId: string): boolean {
  try {
    return localStorage.getItem(key(roastId)) === '1'
  } catch {
    return false
  }
}

function remember(roastId: string, fired: boolean) {
  try {
    if (fired) localStorage.setItem(key(roastId), '1')
    else localStorage.removeItem(key(roastId))
  } catch {
    // private mode: the vote still counts, it just can't be taken back
  }
}

/** Give or take back this device's 🔥; returns the updated burn */
export async function toggleFire(roastId: string): Promise<Roast> {
  const fired = hasFired(roastId)
  remember(roastId, !fired)
  try {
    return await fireRoast(roastId, fired ? -1 : 1)
  } catch (err) {
    remember(roastId, fired)
    throw err
  }
}

export function seasonFires(roast: Roast, seasonNumber: number | undefined): number {
  return seasonNumber === undefined ? 0 : roast.fires?.[seasonNumber] ?? 0
}
