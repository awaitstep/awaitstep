import type { TestSession } from '../api-client'
import { formatClock } from './session-log'

type Schedules = NonNullable<TestSession['schedules']>

/** What the session header shows for schedules, or null for none. */
export interface ScheduleControl {
  running: boolean
  label: 'Start schedule' | 'Stop schedule'
  /** "Next run 09:00" while on; null while off. */
  next: string | null
}

/** The upcoming fires still ahead of `now`, as epoch ms. */
function fireTimesAfter(schedules: Schedules, now: number): number[] {
  return schedules.upcoming.map((iso) => Date.parse(iso)).filter((at) => at > now)
}

/**
 * The Start/Stop schedule control: only for a running session whose code
 * has schedules and whose runner can fire them. "Next run" moves on through
 * the upcoming fires by this clock, without asking the server again.
 */
export function scheduleControl(session: TestSession | null, now: number): ScheduleControl | null {
  if (!session || session.status !== 'running') return null
  if (!session.schedules || !session.capabilities?.schedules) return null
  const { running } = session.schedules
  const next = running ? (fireTimesAfter(session.schedules, now)[0] ?? null) : null
  return {
    running,
    label: running ? 'Stop schedule' : 'Start schedule',
    next: next === null ? null : `Next run ${formatClock(new Date(next).toISOString())}`,
  }
}

/** How long to wait before reading the session again when its upcoming fires are used up. */
export const SCHEDULE_RETRY_MS = 30_000

/**
 * When the header next changes while schedules run: just after the next
 * fire. After the last fire it knows of, the session is read again
 * (`refetch`) for more fires or for "stopped"; while a read fails or brings
 * nothing new, again every 30 s. Null while off.
 */
export function scheduleWake(
  schedules: Schedules | null | undefined,
  now: number,
): { delay: number; refetch: boolean } | null {
  if (!schedules?.running) return null
  const ahead = fireTimesAfter(schedules, now)
  if (ahead.length === 0) return { delay: SCHEDULE_RETRY_MS, refetch: true }
  return { delay: ahead[0]! - now + 1_000, refetch: ahead.length === 1 }
}
