import type { WorkspaceItemListRow } from '@awaitstep/ir'
import type { ApiFailing, ApiRunPage, ApiWorkspaceRun } from '../../../lib/dashboard-api'
import type { RunSummary } from '../../../lib/api-client'
import { runResult } from '../../../components/runs/run-format'
import type { ItemKind, WorkspaceItem } from '../../../types/dashboard/items'
import type { FailingItem, RunPage, WorkspaceRun } from '../../../types/dashboard/runs'

// Runs and workflows as the API lists them → the rows the Runs, Workflows,
// Functions and Overview pages render.

const FAILED = new Set(['errored', 'terminated'])

function isFinished(status: string): boolean {
  return status === 'complete' || FAILED.has(status)
}

function durationOf(run: RunSummary, kind: 'workflow' | 'script'): number | null {
  if (!isFinished(run.status)) return null
  const ms = new Date(run.updatedAt).getTime() - new Date(run.createdAt).getTime()
  if (!Number.isFinite(ms) || ms < 0) return null
  // A function's call that reads no time passing was not measured: its own clock stands still while its
  // code runs, and a call the app made always took the trip there and back.
  return kind === 'script' && ms === 0 ? null : ms
}

export function toWorkspaceRun(
  run: RunSummary,
  item: { name: string; kind: 'workflow' | 'script' },
): WorkspaceRun {
  const result = runResult(run.status)
  return {
    id: run.id,
    workflowId: run.workflowId,
    createdAt: run.createdAt,
    workflowName: item.name,
    kind: item.kind,
    result,
    // The API records no trigger, step, or response yet.
    trigger: null,
    durationMs: durationOf(run, item.kind),
    waitingOn: null,
    httpStatus: null,
    failure: result === 'failed' ? { step: null, message: run.error ?? 'The run failed' } : null,
  }
}

function fromListed(run: ApiWorkspaceRun): WorkspaceRun {
  return toWorkspaceRun(run, { name: run.workflowName, kind: run.kind })
}

export function toRunPage(page: ApiRunPage): RunPage {
  return { data: page.data.map(fromListed), nextCursor: page.nextCursor, counts: page.counts }
}

export function toFailingItem(failing: ApiFailing): FailingItem {
  return {
    item: failing.workflow,
    project: failing.project,
    workspace: { slug: failing.workspace.slug, name: failing.workspace.name },
    run: toWorkspaceRun(failing.run, failing.workflow),
  }
}

/** A workflow or function on a workspace's list. */
export function toWorkspaceItem(row: WorkspaceItemListRow, kind: ItemKind): WorkspaceItem {
  const finished = row.recentRuns.map(runResult)
  return {
    id: row.id,
    name: row.name,
    kind,
    description: row.description,
    status: row.deployed ? 'deployed' : 'draft',
    version: row.version,
    // Oldest first, as the bars are drawn.
    recentRuns: [...finished].reverse(),
    // The latest finished run's result; the time is the latest run's, which is
    // the same run unless one is still going.
    lastRun: finished[0] && row.lastRunAt ? { result: finished[0], at: row.lastRunAt } : null,
    shared: row.shared,
  }
}
