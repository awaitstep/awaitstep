import { cleanAttempts } from './attempts.js'
import { cleanError, cleanText, STEP_KINDS } from './clean-event.js'
import type { PlatformStep } from './history.js'
import { MAX_ATTEMPT, MAX_WAIT_MS, safeText, STEP_NAME_CHARS, stepKey, whole } from './wire.js'

const STATUSES: ReadonlySet<string> = new Set(['running', 'retrying', 'waiting', 'complete', 'errored']) // prettier-ignore
const ENDED: ReadonlySet<string> = new Set(['complete', 'errored'])

/**
 * A step of the platform's record as the tracker keeps it, or null for one that can't be placed. The record
 * comes in by another door than the journal's events, and the same holds for it: nothing it can hold may make
 * a row the app refuses. Its key is worked out here, never taken as given.
 */
export function cleanRecordStep(given: PlatformStep, now: number): PlatformStep | null {
  const p = given as PlatformStep & Record<string, unknown>
  if (!p || typeof p !== 'object') return null
  const idx = whole(p.idx, 999_999_999)
  if (!STEP_KINDS.has(p.kind) || idx === null || idx !== p.idx || !STATUSES.has(p.status))
    return null
  // The name is the platform's own: cut, it would be another step's.
  if (typeof p.name !== 'string' || p.name.length === 0 || p.name.length > STEP_NAME_CHARS)
    return null
  // As the journal keeps it, so that both say the same step.
  const name = safeText(p.name)
  const endedAt = whole(p.endedAt, now)
  if (ENDED.has(p.status) && endedAt === null) return null
  return {
    key: stepKey({ kind: p.kind, index: idx, name }),
    name,
    kind: p.kind,
    idx,
    status: p.status,
    attempt: whole(p.attempt, MAX_ATTEMPT) ?? 0,
    output: cleanText(p.output) ?? null,
    error: cleanError(p.error) ?? null,
    startedAt: whole(p.startedAt, now),
    endedAt: ENDED.has(p.status) ? endedAt : null,
    waitUntil: whole(p.waitUntil, now + MAX_WAIT_MS),
    attempts: cleanAttempts(p.attempts, now),
  }
}
