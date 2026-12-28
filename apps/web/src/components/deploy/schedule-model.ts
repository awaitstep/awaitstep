import {
  nextTimes,
  scheduleOf,
  scheduleProblemIn,
  timetableOf,
  scheduleTriggers,
  type ScheduleDetails,
  type ScheduleEntry,
} from '@awaitstep/ir'

/** A schedule to start from. Weekdays are named, so no one has to know which number Monday is. */
export const SCHEDULE_PRESETS: { cron: string; label: string }[] = [
  { cron: '*/5 * * * *', label: 'Every 5 minutes' },
  { cron: '0 * * * *', label: 'Every hour' },
  { cron: '0 9 * * *', label: 'Every day at 09:00' },
  { cron: '0 9 * * MON-FRI', label: 'Weekdays at 09:00' },
  { cron: '0 9 * * MON', label: 'Mondays at 09:00' },
  { cron: '0 9 1 * *', label: 'The 1st of each month at 09:00' },
]

/** Every timezone the browser knows, UTC first. */
export function timeZones(): string[] {
  const known =
    typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
  return ['UTC', ...known.filter((zone) => zone !== 'UTC')]
}

// The inputs a schedule had before its handler took over, by the entry that
// replaced it: they follow the schedule when the list or its tab changes.
const setAside = new WeakMap<ScheduleDetails, { params: unknown }>()

/** An entry left to its handler: it carries no inputs, and its own are kept for {@link takenBack}. */
export function leftToHandler(entry: ScheduleEntry): ScheduleEntry {
  const next = entryWith(entry, { params: undefined, paramsFrom: 'handler' })
  if (typeof entry !== 'string' && entry.params !== undefined && typeof next !== 'string') {
    setAside.set(next, { params: entry.params })
  }
  return next
}

/** An entry with its own inputs again: the ones it had, or `blank` when it never had any. */
export function takenBack(entry: ScheduleEntry, blank: unknown): ScheduleEntry {
  const kept = typeof entry === 'string' ? undefined : setAside.get(entry)
  return entryWith(entry, { params: kept ? kept.params : blank, paramsFrom: undefined })
}

/** An entry with one part changed, kept as a bare cron while that says it all. */
export function entryWith(
  entry: ScheduleEntry,
  change: { cron?: string; timezone?: string; params?: unknown; paramsFrom?: 'handler' },
): ScheduleEntry {
  const current: ScheduleDetails = typeof entry === 'string' ? { cron: entry } : entry
  const cron = change.cron ?? current.cron
  const timezone = 'timezone' in change ? change.timezone : current.timezone
  const params = 'params' in change ? change.params : current.params
  const paramsFrom = 'paramsFrom' in change ? change.paramsFrom : current.paramsFrom
  const zoned = timezone !== undefined && timezone !== 'UTC'
  if (!zoned && params === undefined && paramsFrom === undefined) return cron
  const next: ScheduleDetails = {
    cron,
    ...(zoned && { timezone }),
    ...(params !== undefined && { params }),
    ...(paramsFrom !== undefined && { paramsFrom }),
  }
  const kept = setAside.get(current)
  if (kept && paramsFrom !== undefined) setAside.set(next, kept)
  return next
}

export type ScheduleReading =
  { state: 'blank' } | { state: 'problem'; problem: string } | { state: 'ok'; next: string[] }

/** What a row says under its fields: what is wrong, or when it fires next, in its timezone. */
export function readSchedule(entry: ScheduleEntry, now: number, count = 3): ScheduleReading {
  const schedule = scheduleOf(entry)
  if (schedule.cron === '') return { state: 'blank' }
  const problem = scheduleProblemIn(entry, now)
  if (problem) return { state: 'problem', problem }
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: schedule.timezone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  return {
    state: 'ok',
    next: nextTimes(timetableOf(schedule), now, count).map((time) => format.format(time)),
  }
}

/**
 * The UTC cron triggers each schedule outside UTC deploys as, worked out with the list's other
 * readable schedules as a deploy does: undefined for a schedule in UTC or one that can't be read.
 */
export function zonedTriggers(
  entries: readonly ScheduleEntry[],
  now: number,
): (string[] | undefined)[] {
  const readable = entries.flatMap((entry, i) => {
    const schedule = scheduleOf(entry)
    return schedule.cron !== '' && !scheduleProblemIn(entry, now) ? [{ schedule, i }] : []
  })
  const triggers = scheduleTriggers(
    readable.map((item) => item.schedule),
    now,
  )
  const byIndex = new Map(readable.map((item, at) => [item.i, triggers[at]]))
  return entries.map((_, i) => {
    const item = readable.find((known) => known.i === i)
    return item && item.schedule.timezone !== 'UTC' ? byIndex.get(i) : undefined
  })
}

/** A params field's text as the value it stands for; blank is no params. */
export function paramsFromText(text: string): { ok: true; params: unknown } | { ok: false } {
  if (text.trim() === '') return { ok: true, params: undefined }
  try {
    return { ok: true, params: JSON.parse(text) as unknown }
  } catch {
    return { ok: false }
  }
}
