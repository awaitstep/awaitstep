// What the tracker keeps of an inline node's run-throughs. Not durable, it runs again every time the run's
// code does, and its marks land in any order: so not a list of tries to pair them into, only how often it
// began and ended and when it last did each. Any order of the same marks leaves the same four numbers.
import type { StepRow } from './tracker-state.js'

export interface InlineRuns {
  /** How many times it was said to begin, and to end. One of each is one run-through; a lost mark leaves them apart. */
  starts: number
  ends: number
  /** When it last began and last ended, by the marks' own clock; null for never. */
  lastStart: number | null
  lastEnd: number | null
}

const count = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 0)
const time = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** An inline node's run-throughs as its row keeps them, in the column a durable step keeps its tries in. */
export function inlineRuns(row: Pick<StepRow, 'attempts'>): InlineRuns {
  let kept: Record<string, unknown> = {}
  try {
    const parsed: unknown = row.attempts ? JSON.parse(row.attempts) : null
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      kept = parsed as Record<string, unknown>
  } catch {
    // Not ours: as if nothing had been kept.
  }
  return {
    starts: count(kept.starts),
    ends: count(kept.ends),
    lastStart: time(kept.lastStart),
    lastEnd: time(kept.lastEnd),
  }
}

/** The same run-throughs as the text a row keeps. The same text for the same numbers. */
export const keptInlineRuns = (runs: InlineRuns): string =>
  JSON.stringify({
    starts: runs.starts,
    ends: runs.ends,
    lastStart: runs.lastStart,
    lastEnd: runs.lastEnd,
  })

/**
 * An inline row closed from outside its own marks (its run ended), at `at`: kept as its latest end, so a
 * mark from before then that lands late does not set it going again.
 */
export function closedInline<R extends StepRow>(
  row: R,
  at: number,
  outcome: Pick<StepRow, 'status' | 'error'>,
): R {
  const runs = inlineRuns(row)
  return {
    ...row,
    ...outcome,
    ended_at: row.ended_at ?? at,
    attempts: keptInlineRuns({ ...runs, lastEnd: Math.max(runs.lastEnd ?? at, at) }),
  }
}
