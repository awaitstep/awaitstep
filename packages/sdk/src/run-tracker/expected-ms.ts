import type { Duration } from '../runtime.js'

const UNIT_MS = new Map<string, number>([
  ['ms', 1],
  ['msec', 1],
  ['millisecond', 1],
  ['s', 1000],
  ['sec', 1000],
  ['second', 1000],
  ['m', 60_000],
  ['min', 60_000],
  ['minute', 60_000],
  ['h', 3_600_000],
  ['hr', 3_600_000],
  ['hour', 3_600_000],
  ['d', 86_400_000],
  ['day', 86_400_000],
  ['w', 604_800_000],
  ['week', 604_800_000],
  ['month', 2_592_000_000],
  ['year', 31_536_000_000],
])

const DURATION_CHARS = 64

/**
 * A duration in milliseconds, or `fallback` for one that can't be read. Never throws, and takes every unit a
 * platform does: the journal only works out when to expect the run, and the platform judges the value itself.
 */
export function expectedMs(duration: Duration | undefined, fallback: number): number {
  if (typeof duration === 'number')
    return Number.isFinite(duration) && duration >= 0 ? duration : fallback
  // No duration a platform takes is this long, and none is worth the time a long text takes to read.
  if (typeof duration !== 'string' || duration.length > DURATION_CHARS) return fallback
  const match = /^\s*((?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*([a-z]+)\s*$/i.exec(duration)
  if (!match) return fallback
  const unit = match[2]!.toLowerCase()
  // The unit as it is written (`ms`, `s`), then as a plural.
  const ms = UNIT_MS.get(unit) ?? UNIT_MS.get(unit.replace(/s$/, ''))
  const n = Number(match[1])
  return ms === undefined || !Number.isFinite(n * ms) ? fallback : n * ms
}
