import type { ItemRunStatus } from '@awaitstep/ir'

/** What one status request may name; older rows are asked about as these end. */
export const MAX_POLLED_RUNS = 100

const ENDED = new Set(['complete', 'errored', 'terminated'])

/** The rows a list keeps asking about: its newest still going. */
export function runningIds(rows: readonly ItemRunStatus[]): string[] {
  return rows
    .filter((row) => !ENDED.has(row.status))
    .slice(0, MAX_POLLED_RUNS)
    .map((row) => row.id)
}

/** Whether the rows shown are out of date: a run moved on, or one asked about is gone. */
export function runsMoved(
  rows: readonly ItemRunStatus[],
  askedIds: readonly string[],
  statuses: readonly ItemRunStatus[],
): boolean {
  const shown = new Map(rows.map((row) => [row.id, row.status]))
  if (statuses.length < askedIds.length) return true
  return statuses.some((run) => shown.get(run.id) !== run.status)
}
