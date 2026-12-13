import { timeAgoOrDay } from '../../lib/time'
import type { WorkspaceItem } from '../../types/dashboard/items'
import { RESULT_LABEL } from '../runs/run-format'
import type { RunOutcome } from '../ui/run-history-bars'

// How a workspace's workflows and functions read on their lists, in the
// boards' words: "Deployed · v12", "Failed 5m ago".

/** Its latest finished run failed. */
export function isFailing(item: Pick<WorkspaceItem, 'lastRun'>): boolean {
  return item.lastRun?.result === 'failed'
}

/** The status pill's look: green once deployed. */
export function statusVariant(item: Pick<WorkspaceItem, 'status'>): 'success' | 'neutral' {
  return item.status === 'deployed' ? 'success' : 'neutral'
}

/** "Deployed · v12", or "Draft". */
export function statusLabel(item: Pick<WorkspaceItem, 'status' | 'version'>): string {
  return item.status === 'deployed' && item.version !== null
    ? `Deployed · v${item.version}`
    : 'Draft'
}

/** "Failed 5m ago", "Succeeded 22m ago", or "Never run". */
export function lastRunLabel(item: WorkspaceItem, now: Date = new Date()): string {
  if (!item.lastRun) return 'Never run'
  return `${RESULT_LABEL[item.lastRun.result]} ${timeAgoOrDay(item.lastRun.at, now)}`
}

/** The finished runs among the last ten, for `RunHistoryBars`. */
export function runOutcomes(item: WorkspaceItem): RunOutcome[] {
  return item.recentRuns.flatMap((result): RunOutcome[] =>
    result === 'succeeded' ? ['ok'] : result === 'failed' ? ['fail'] : [],
  )
}
