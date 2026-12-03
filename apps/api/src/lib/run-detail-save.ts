import { nanoid } from 'nanoid'
import { resolveStepNode } from '@awaitstep/codegen'
import { RUN_END_REPORTED, TERMINAL_RUN_STATUSES } from '@awaitstep/db'
import type { WorkflowProvider, WorkflowRunDetail } from '@awaitstep/codegen'
import type { ActiveRunForSync, DatabaseAdapter, UpsertRunStepData } from '@awaitstep/db'
import type { AppEmails } from '../types.js'
import { tellRunFailed } from './run-failure.js'
import { parseStepManifest } from './step-manifest.js'

/**
 * Records what a provider said of a run: its status, output, error and
 * steps. A failure is told once: by the read that moved the run to it, or the
 * one that confirmed the failure the run itself reported.
 */
export async function saveRunDetail(
  db: DatabaseAdapter,
  provider: WorkflowProvider,
  entry: ActiveRunForSync,
  detail: WorkflowRunDetail,
  emails?: AppEmails,
): Promise<void> {
  const { run } = entry
  const unconfirmed = endUnconfirmed(entry)

  const updates: { status?: string; output?: string; error?: string } = {}
  if (
    detail.status !== 'unknown' &&
    detail.status !== run.status &&
    !(unconfirmed && endNotNotedYet(run, detail))
  ) {
    updates.status = detail.status
  }
  const output =
    detail.output === undefined || detail.output === null ? null : JSON.stringify(detail.output)
  const error = detail.error ? JSON.stringify(detail.error) : null
  if (output !== null && output !== run.output) updates.output = output
  if (error !== null && error !== run.error) updates.error = error
  const said = { ...updates, ...(detail.endedAt && { updatedAt: detail.endedAt }) }
  let failed = false
  if (updates.status) {
    // Moved only from the status this sync read: of two syncs seeing the
    // same change (the read after its end and a live stream), one moves it and tells.
    const moved = await db.updateRunFromStatus(run.id, run.status, {
      ...said,
      status: updates.status,
    })
    failed = moved && updates.status === 'errored'
  } else if (unconfirmed && detail.status === run.status) {
    // The provider has the end the run reported: of all that read it, one
    // confirms it, saving what the provider has of it, and tells.
    const confirmed = await db.confirmRunEnd(run.id, run.status, said)
    failed = confirmed && run.status === 'errored'
  } else if (!unconfirmed && Object.keys(updates).length > 0) {
    // Not onto an end still to be confirmed: what it holds is its report's until its provider agrees or moves it.
    await db.updateRun(run.id, said)
  }

  // Neither waits on the other: a run that has ended may not be read again, and telling can be slow.
  const after = await Promise.allSettled([
    storeSteps(db, provider, entry, detail),
    failed && tellFailed(db, entry, detail, emails),
  ])
  for (const done of after) if (done.status === 'rejected') throw done.reason
}

const ENDED: ReadonlySet<string> = new Set(TERMINAL_RUN_STATUSES)
const GOING: ReadonlySet<string> = new Set(['queued', 'running', 'waiting'])

/** Whether the run's end is only its own report's: its provider has yet to confirm it. */
export function endUnconfirmed(entry: Pick<ActiveRunForSync, 'run' | 'reported'>): boolean {
  return entry.reported === RUN_END_REPORTED && ENDED.has(entry.run.status)
}

/** Whether a provider's answer says anything of how the run is, past still going. */
export function endNoted(detail: WorkflowRunDetail): boolean {
  return !GOING.has(detail.status) && detail.status !== 'unknown'
}

/** A run says it ended before its provider has noted it: for this long, "still going" is taken as that. */
const END_NOTED_WITHIN_MS = 10_000

/** Whether the provider's "still going" is only it not having noted an end the run just reported. */
function endNotNotedYet(run: { updatedAt: string }, detail: WorkflowRunDetail): boolean {
  return GOING.has(detail.status) && Date.now() - Date.parse(run.updatedAt) < END_NOTED_WITHIN_MS
}

/** Tells a failed run's watchers, with the step it failed at. */
function tellFailed(
  db: DatabaseAdapter,
  entry: ActiveRunForSync,
  detail: WorkflowRunDetail,
  emails?: AppEmails,
): Promise<void> {
  return tellRunFailed(
    db,
    {
      place: entry.place,
      workflowId: entry.run.workflowId,
      workflowName: entry.workflowName,
      errorMessage: failedMessage(detail),
    },
    failedStep(detail)?.name ?? null,
    emails,
  )
}

async function storeSteps(
  db: DatabaseAdapter,
  provider: WorkflowProvider,
  entry: ActiveRunForSync,
  detail: WorkflowRunDetail,
): Promise<void> {
  // Read from the provider each time they are shown: nothing of them is stored.
  if (provider.liveSteps || detail.steps.length === 0) return
  const manifest = parseStepManifest(entry.configSnapshot)
  const rows: UpsertRunStepData[] = detail.steps.map((step) => ({
    id: nanoid(),
    nodeId: (manifest && resolveStepNode(manifest, step.name)) ?? null,
    stepName: step.name,
    kind: step.kind,
    stepIndex: step.index,
    status: step.status,
    attemptCount: step.attemptCount,
    error: step.error ? JSON.stringify(step.error) : null,
    startedAt: step.start ?? null,
    endedAt: step.end ?? null,
    ...storedOutput(step.output),
    attempts: step.attempts?.length ? JSON.stringify(step.attempts) : null,
  }))
  await db.upsertRunSteps(entry.run.id, rows)
}

/** A step's output is kept up to this many characters of JSON; past it, cut and flagged. */
export const STEP_OUTPUT_LIMIT = 64 * 1024

export function storedOutput(output: unknown): { output: string | null; outputTruncated: boolean } {
  if (output === undefined || output === null) return { output: null, outputTruncated: false }
  let json: string
  try {
    json = JSON.stringify(output) ?? 'null'
  } catch {
    json = JSON.stringify(String(output))
  }
  if (json.length <= STEP_OUTPUT_LIMIT) return { output: json, outputTruncated: false }
  return { output: json.slice(0, STEP_OUTPUT_LIMIT), outputTruncated: true }
}

/** The step a failed run stopped at: the last one that errored. */
function failedStep(detail: WorkflowRunDetail): WorkflowRunDetail['steps'][number] | undefined {
  const errored = detail.steps.filter((step) => step.status === 'errored')
  return errored[errored.length - 1]
}

/** What the run said went wrong, else what its failed step said. */
function failedMessage(detail: WorkflowRunDetail): string | undefined {
  // A provider's answer, passed through unparsed: only text counts as a message.
  return [detail.error?.message, failedStep(detail)?.error?.message].find(
    (message) => typeof message === 'string' && message !== '',
  )
}
