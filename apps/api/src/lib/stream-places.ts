/** Run streams one person holds open at once, in this process; their keys, as many again. */
export const STREAMS_PER_USER = 20
/** Run streams one organization holds open at once, in this process; its keys, as many again. */
export const STREAMS_PER_ORG = 100
/**
 * A place not renewed for this long is free again: a Worker whose viewer has
 * gone may be ended without running what would give the place back.
 */
export const STREAM_PLACE_MS = 30_000

export interface StreamPlace {
  /** Keeps the place; false when it went to be free again. */
  renew(): boolean
  giveBack(): void
}

/** Counts the streams open per person and per organization; null when there is no place for one more. */
export function streamPlaces(now: () => number = () => Date.now()) {
  const open = new Set<{ userId: string; organizationId: string; until: number }>()
  return {
    take(userId: string, organizationId: string): StreamPlace | null {
      let ofUser = 0
      let ofOrg = 0
      for (const place of open) {
        if (place.until <= now()) {
          open.delete(place)
          continue
        }
        if (place.userId === userId) ofUser++
        if (place.organizationId === organizationId) ofOrg++
      }
      if (ofUser >= STREAMS_PER_USER || ofOrg >= STREAMS_PER_ORG) return null
      const place = { userId, organizationId, until: now() + STREAM_PLACE_MS }
      open.add(place)
      return {
        renew() {
          if (!open.has(place)) return false
          place.until = now() + STREAM_PLACE_MS
          return true
        },
        giveBack: () => void open.delete(place),
      }
    },
  }
}
