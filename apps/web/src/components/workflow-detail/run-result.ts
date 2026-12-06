import type { ItemRunRow } from '@awaitstep/ir'
import { runResult } from '../../data/dashboard/api/runs'

/** How long a finished run took, in ms; null while it is still going or paused. */
export function runDurationMs(
  run: Pick<ItemRunRow, 'status' | 'createdAt' | 'updatedAt'>,
): number | null {
  const result = runResult(run.status)
  if (result !== 'succeeded' && result !== 'failed') return null
  return Math.max(0, Date.parse(run.updatedAt) - Date.parse(run.createdAt))
}
