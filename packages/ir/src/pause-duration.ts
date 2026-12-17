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
 * Why `value` can't be how long a Sleep pauses or a Wait for Event waits, or null when it can: a
 * whole number, one space and a unit (seconds, minutes, hours or days, in lower case), above zero
 * and at most 365 days, or a whole number of milliseconds. Generated code hands the text to the runtime as
 * written, so anything else (an expression, a unit in capitals, a typo) would fail the run or pause
 * for the wrong time.
 * The message completes "The duration …".
 */
export function pauseDurationProblem(value: unknown): string | null {
  if (typeof value === 'number') {
    return Number.isInteger(value) ? lengthProblem(value) : 'is not a whole number of milliseconds'
  }
  if (typeof value !== 'string' || !value.trim()) return 'is empty'
  if (value.includes('{{') && scanExpressions(value).length > 0) {
    return 'is a fixed length of time: an expression can’t set it'
  }
  const match = PAUSE.exec(value)
  if (!match) {
    return 'can’t be read: write a number, a space and seconds, minutes, hours or days in lower case, like 30 seconds'
  }
  return lengthProblem(Number(match[1]) * UNIT_MS[match[2]!]!)
}

function lengthProblem(ms: number): string | null {
  if (Number.isNaN(ms) || ms <= 0) return 'is 0 or negative'
  return ms > MAX_PAUSE_MS ? 'is over 365 days' : null
}
