import { scanExpressions } from './expressions/parse.js'

const UNIT_MS: Readonly<Record<string, number>> = {
  second: 1000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
}

/** The longest a Sleep or a Wait for Event may pause. */
export const MAX_PAUSE_MS = 365 * 86_400_000

// As the Workflows engine reads it, and no looser: it wants a space before the unit and the unit in
// lower case. `2 Hours` is two milliseconds to it, and `1day` or a leading space is no number at all.
const PAUSE = /^(\d+) (second|minute|hour|day)s?$/

/**
 * A duration as every duration field holds it, the way the canvas writes it and the Workflows engine
 * reads it: a whole number, one space and a unit (seconds, minutes, hours or days, in lower case),
 * or a whole number of milliseconds. Its length in milliseconds, or why it isn't one (the message
 * completes "The duration …"). Generated code hands the text to the runtime as written, so anything
 * else (an expression, a unit in capitals or short, a typo) would fail the run or wait for the wrong
 * time.
 */
export function readDuration(value: unknown): number | string {
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) return 'is not a whole number of milliseconds'
    return value > 0 ? value : 'is 0 or negative'
  }
  if (typeof value !== 'string' || !value.trim()) return 'is empty'
  if (value.includes('{{') && scanExpressions(value).length > 0) {
    return 'is a fixed length of time: an expression can’t set it'
  }
  const match = PAUSE.exec(value)
  if (!match) {
    return 'can’t be read: write a number, a space and seconds, minutes, hours or days in lower case, like 30 seconds'
  }
  const ms = Number(match[1]) * UNIT_MS[match[2]!]!
  return ms > 0 ? ms : 'is 0 or negative'
}

/**
 * Why `value` can't be how long a Sleep pauses, a Wait for Event waits or a Call Workflow waits for
 * its run, or null when it can: a {@link readDuration} of at most 365 days.
 */
export function pauseDurationProblem(value: unknown): string | null {
  const ms = readDuration(value)
  if (typeof ms === 'string') return ms
  return ms > MAX_PAUSE_MS ? 'is over 365 days' : null
}
