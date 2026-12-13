import type { TestScheduleFire } from '@awaitstep/codegen'
import {
  nextAfter,
  sameSchedule,
  scheduleOf,
  timetableOf,
  type ScheduleEntry,
  type Timetable,
} from '@awaitstep/ir'

/** A schedule a session's code holds: what picks it, never its params. */
export interface SessionSchedule {
  cron: string
  timezone: string
}

/** The most fires one Start schedule hands the runner: a day of every-minute. */
export const MAX_SCHEDULE_FIRES = 1440

/** The Trigger node's schedules as a session records them, each once. */
export function sessionSchedulesOf(
  entries: readonly ScheduleEntry[] | undefined,
): SessionSchedule[] {
  const schedules: SessionSchedule[] = []
  for (const entry of entries ?? []) {
    const { cron, timezone } = scheduleOf(entry)
    if (!schedules.some((known) => sameSchedule(known, { cron, timezone }))) {
      schedules.push({ cron, timezone })
    }
  }
  return schedules
}

/** A session's stored schedules; none for a missing or unreadable value. */
export function readSessionSchedules(stored: string | null): SessionSchedule[] {
  if (!stored) return []
  try {
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is SessionSchedule =>
        !!item && typeof item.cron === 'string' && typeof item.timezone === 'string',
    )
  } catch {
    return []
  }
}

function tableOf(schedule: SessionSchedule): Timetable | null {
  try {
    return timetableOf(schedule)
  } catch {
    // Checked when saved; a session's copy is never trusted to parse.
    return null
  }
}

/**
 * Every time the schedules fire after `from` and up to `until` (epoch
 * milliseconds), oldest first, at most `max`. Merged as they go, so the work
 * is `max` steps however many schedules there are.
 */
export function scheduleFires(
  schedules: readonly SessionSchedule[],
  from: number,
  until: number,
  max: number = MAX_SCHEDULE_FIRES,
): TestScheduleFire[] {
  const heads = schedules.flatMap((schedule) => {
    const table = tableOf(schedule)
    const at = table ? nextAfter(table, from) : null
    return table && at !== null ? [{ schedule, table, at }] : []
  })
  const fires: TestScheduleFire[] = []
  while (fires.length < max) {
    let soonest: (typeof heads)[number] | undefined
    for (const head of heads) {
      if (head.at <= until && (!soonest || head.at < soonest.at)) soonest = head
    }
    if (!soonest) break
    fires.push({ at: soonest.at, cron: soonest.schedule.cron, timezone: soonest.schedule.timezone })
    soonest.at = nextAfter(soonest.table, soonest.at) ?? Number.POSITIVE_INFINITY
  }
  return fires
}
