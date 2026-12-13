/**
 * Ceilings on how often generated code may repeat something. Nothing on the provider's side bounds a loop
 * or a retry policy, so a mistyped number or an empty condition would run, and be billed, for as long as
 * the provider let it.
 */

/** The most turns a `times` loop may be given. */
export const MAX_LOOP_COUNT = 10_000

/** The turns a `while` loop stops after unless its node says otherwise. */
export const DEFAULT_MAX_LOOP_ITERATIONS = 100_000

/** The most turns a `while` loop's node may allow it. */
export const MAX_LOOP_ITERATIONS = 10_000_000

/** The most retries a step may be given. */
export const MAX_STEP_RETRIES = 100

/** The turns a `while` loop node allows: its own number when that is a whole one within the ceiling. */
export function maxLoopIterations(data: { maxIterations?: unknown }): number {
  const set = data.maxIterations
  return typeof set === 'number' && Number.isInteger(set) && set >= 1 && set <= MAX_LOOP_ITERATIONS
    ? set
    : DEFAULT_MAX_LOOP_ITERATIONS
}
