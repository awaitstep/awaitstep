import { parseCron, type CronExpression } from './cron.js'
import { MINUTE_MS, offsetIn } from './zone.js'

// A schedule in a timezone, as cron expressions read in UTC: what a platform
// whose cron triggers only keep UTC (Cloudflare's) is given. The expressions
// fire at least whenever the schedule is due, at each offset the zone keeps
// and at the minute its clock jumps forward; they may fire more often, and
// the schedule's own clock (`isDue`) decides each time. So a run never
// fires twice and never at a time its own clock does not name.

const DAY_MINUTES = 24 * 60
const DAY_MS = DAY_MINUTES * MINUTE_MS
/** The zone's offsets are read over this many years from the start of the current one. */
const YEARS = 3

interface Group {
  minutes: Set<number>
  hours: Set<number>
  /** Day of month, month and weekday, as written. */
  days: string
}

interface ClockChanges {
  offsets: number[]
  jumps: { at: number; from: number; to: number }[]
}

const changesByZone = new Map<string, ClockChanges>()
/** More than every zone `Intl` knows; past it the oldest entry goes first. */
const MAX_ZONES = 1024

/** A zone with no clock changes of its own: `Etc/GMT+5`, `+05:30`, UTC. */
const FIXED = /^(?:Etc\/|[+-]\d|UTC$|GMT$)/

/**
 * The offsets a zone keeps over the window, and the minutes its clock jumps forward at. Worked out
 * once a year per zone, whatever spelling names it, and at once for a zone that never changes.
 */
function clockChanges(timeZone: string, now: number): ClockChanges {
  const zone = new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone
  if (FIXED.test(zone)) return { offsets: [offsetIn(timeZone, now)], jumps: [] }
  const year = new Date(now).getUTCFullYear()
  const key = `${zone}\0${year}`
  let changes = changesByZone.get(key)
  if (!changes) {
    changes = readClockChanges(zone, Date.UTC(year, 0, 1), Date.UTC(year + YEARS, 0, 1))
    if (changesByZone.size >= MAX_ZONES) changesByZone.delete(changesByZone.keys().next().value!)
    changesByZone.set(key, changes)
  }
  return changes
}

function readClockChanges(timeZone: string, from: number, to: number): ClockChanges {
  const offsets = new Set<number>()
  const jumps: { at: number; from: number; to: number }[] = []
  let previous = offsetIn(timeZone, from)
  offsets.add(previous)
  for (let day = from + DAY_MS; day <= to; day += DAY_MS) {
    const offset = offsetIn(timeZone, day)
    if (offset !== previous) {
      // The first minute of the day before that keeps the new offset.
      let low = day - DAY_MS
      let high = day
      while (high - low > MINUTE_MS) {
        const middle = low + Math.floor((high - low) / 2 / MINUTE_MS) * MINUTE_MS
        if (offsetIn(timeZone, middle) === offset) high = middle
        else low = middle
      }
      if (offset > previous) jumps.push({ at: high, from: previous, to: offset })
      offsets.add(offset)
      previous = offset
    }
  }
  return { offsets: [...offsets], jumps }
}

const mod = (value: number, by: number) => ((value % by) + by) % by

/**
 * A field's values as Cloudflare reads them: runs of three or more as ranges, and `*` for all of
 * them unless `restricted`: a day field written out in full still counts as set, so beside the other
 * day field it keeps meaning "either".
 */
function field(values: Iterable<number>, first: number, last: number, restricted = false): string {
  const sorted = [...new Set(values)].sort((a, b) => a - b)
  if (sorted.length === last - first + 1 && !restricted) return '*'
  const parts: string[] = []
  for (let i = 0; i < sorted.length;) {
    let end = i
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end]! + 1) end++
    if (end - i >= 2) parts.push(`${sorted[i]}-${sorted[end]}`)
    else for (let k = i; k <= end; k++) parts.push(String(sorted[k]))
    i = end + 1
  }
  return parts.join(',')
}

/** The day fields for times the shift moved by `shift` days (one either way). */
function shiftedDays(cron: CronExpression, written: string[], shift: number): string {
  if (shift === 0) return written.join(' ')
  const months =
    written[1] === '*'
      ? '*'
      : field(
          [...cron.months].flatMap((month) => [month, mod(month - 1 + shift, 12) + 1]),
          1,
          12,
          true,
        )
  const specialDay =
    !cron.anyDayOfMonth &&
    (cron.lastDay || cron.lastWeekdayOfMonth || cron.nearestWeekdayTo.length > 0)
  const specialWeekday =
    !cron.anyWeekday && (cron.lastWeekdays.size > 0 || cron.nthWeekdays.length > 0)
  // A day named by its place in the month or week can't be moved in cron: any day will do.
  if (specialDay || specialWeekday) return `* ${months} *`
  const days = cron.anyDayOfMonth
    ? '*'
    : field(
        [...cron.days].flatMap((day) => {
          const moved = day + shift
          // Over a month's end: the day before the 1st is the 28th to the 31st, and the 1st follows them.
          if (moved < 1) return [28, 29, 30, 31]
          return shift > 0 && day >= 28 ? [moved > 31 ? 1 : moved, 1] : [moved]
        }),
        1,
        31,
        true,
      )
  const weekdays = cron.anyWeekday
    ? '*'
    : field(
        [...cron.weekdays].map((weekday) => mod(weekday + shift, 7) + 1),
        1,
        7,
        true,
      )
  return `${days} ${months} ${weekdays}`
}

/**
 * The UTC cron expressions that fire whenever a schedule in `timeZone` is due:
 * one per set of day fields, usually one in all. A schedule in UTC is its own.
 * `now` picks the years whose clock changes are read (this one and the next two).
 */
export function utcCrons(
  schedule: { cron: string; timezone: string },
  now: number = Date.now(),
): string[] {
  if (schedule.timezone === 'UTC') return [schedule.cron.trim()]
  const cron = parseCron(schedule.cron)
  const written = schedule.cron.trim().split(/\s+/).slice(2)
  const { offsets, jumps } = clockChanges(schedule.timezone, now)

  const groups: Group[] = []
  const groupFor = (days: string): Group => {
    let group = groups.find((known) => known.days === days)
    if (!group) groups.push((group = { minutes: new Set(), hours: new Set(), days }))
    return group
  }
  const add = (utcMinute: number, days: string) => {
    const group = groupFor(days)
    group.minutes.add(utcMinute % 60)
    group.hours.add(Math.floor(utcMinute / 60))
  }

  const byShift = new Map<number, string>()
  const daysFor = (shift: number) => {
    let days = byShift.get(shift)
    if (days === undefined) byShift.set(shift, (days = shiftedDays(cron, written, shift)))
    return days
  }
  for (const offset of offsets) {
    for (const hour of cron.hours) {
      for (const minute of cron.minutes) {
        const utc = hour * 60 + minute - offset
        add(mod(utc, DAY_MINUTES), daysFor(Math.floor(utc / DAY_MINUTES)))
      }
    }
  }

  // A time the clock jumps over fires at the first minute after the jump.
  const gapMonths = new Set<number>()
  const gapMinutes = new Set<number>()
  for (const jump of jumps) {
    // The clock showed `shownBefore` last, then skipped the next `to - from` minutes.
    const shownBefore = mod(jump.at / MINUTE_MS - 1 + jump.from, DAY_MINUTES)
    const skipped = (shown: number) => {
      const after = mod(shown - shownBefore, DAY_MINUTES)
      return after >= 1 && after <= jump.to - jump.from
    }
    const hit = [...cron.hours].some((hour) =>
      [...cron.minutes].some((minute) => skipped(hour * 60 + minute)),
    )
    if (!hit) continue
    gapMinutes.add(mod(jump.at / MINUTE_MS, DAY_MINUTES))
    gapMonths.add(new Date(jump.at).getUTCMonth() + 1)
  }
  // One the triggers above already fire at every day (every 30 minutes, say) needs none of its own.
  const everyDay = groups.find((group) => group.days === '* * *')
  const covered = (minute: number) =>
    !!everyDay && everyDay.minutes.has(minute % 60) && everyDay.hours.has(Math.floor(minute / 60))
  const uncovered = [...gapMinutes].filter((minute) => !covered(minute))
  if (uncovered.length > 0) {
    const days = `* ${field(gapMonths, 1, 12)} *`
    for (const minute of uncovered) add(minute, days)
  }

  return groups.map(
    (group) => `${field(group.minutes, 0, 59)} ${field(group.hours, 0, 23)} ${group.days}`,
  )
}

/** The offsets from UTC, in minutes, the zone keeps this year and the next two. */
export function zoneOffsets(timeZone: string, now: number = Date.now()): number[] {
  return timeZone === 'UTC' ? [0] : [...clockChanges(timeZone, now).offsets]
}

/** One UTC cron that fires at least whenever any of these does: their times, on any day they share. */
function mergedCron(crons: readonly string[]): string {
  const minutes = new Set<number>()
  const hours = new Set<number>()
  const days = new Set<string>()
  for (const text of crons) {
    const cron = parseCron(text)
    for (const minute of cron.minutes) minutes.add(minute)
    for (const hour of cron.hours) hours.add(hour)
    days.add(text.trim().split(/\s+/).slice(2).join(' '))
  }
  const day = days.size === 1 ? [...days][0]! : '* * *'
  return `${field(minutes, 0, 59)} ${field(hours, 0, 23)} ${day}`
}

/**
 * The UTC cron triggers each schedule fires on, in order. A schedule in UTC is its own; one in
 * another timezone has its {@link utcCrons}, as long as the schedules outside UTC take one trigger
 * between them, as a shared every-minute trigger would. When theirs would take more, they share one
 * trigger made of all their times instead, so a schedule in a timezone never uses up more of an
 * account's cron triggers than one in UTC.
 */
export function scheduleTriggers(
  schedules: readonly { cron: string; timezone: string }[],
  now: number = Date.now(),
): string[][] {
  const own = schedules.map((schedule) => utcCrons(schedule, now))
  const utc = new Set(own.filter((_, i) => schedules[i]!.timezone === 'UTC').flat())
  const zoned = own.filter((_, i) => schedules[i]!.timezone !== 'UTC').flat()
  if (new Set(zoned.filter((cron) => !utc.has(cron))).size <= 1) return own
  const shared = mergedCron(zoned)
  return schedules.map((schedule, i) => (schedule.timezone === 'UTC' ? own[i]! : [shared]))
}
