import type { WorkflowProvider, WorkflowRunDetail } from '@awaitstep/codegen'
import type {
  DatabaseAdapter,
  RunStateWithSteps,
  RunStepExtras,
  RunSyncTarget,
} from '@awaitstep/db'
import {
  isLiveStepId,
  liveRunSteps,
  liveStepExtras,
  liveStepsOf,
  STEPS_UNAVAILABLE,
  type LiveSteps,
} from './live-steps.js'
import { errorForLog } from './log-error.js'
import { createLogger } from './logger.js'
import { resolveProvider } from './provider-resolver.js'
import { runRecordView, runStepsView, type RunStepsView, type RunView } from './run-view.js'
import { coalescedMembers, parseStepManifest } from './step-manifest.js'

const log = createLogger('run-view')

/**
 * A run as its page shows it, for a read of it just made: its record as that
 * read left it, and its steps, from the read itself where the provider's are
 * live (no second read of the provider), else as stored. Null when the run is
 * gone.
 */
export function runView(
  db: DatabaseAdapter,
  runId: string,
  workflowId: string,
  target: RunSyncTarget | undefined,
  detail: WorkflowRunDetail | null,
  provider?: Pick<WorkflowProvider, 'liveSteps'>,
): Promise<RunView | null> {
  return viewWith(db, runId, workflowId, liveStepsFrom(target, detail, provider))
}

/**
 * What moves on a run's page, for a poll of it; null when the run isn't that
 * workflow's. One statement where steps are stored; where a provider's are
 * read live, that read goes out beside it.
 */
export async function runPageState(
  db: DatabaseAdapter,
  runId: string,
  workflowId: string,
  organizationId: string,
  only?: WorkflowProvider,
): Promise<RunView | null> {
  const [live, found] = await Promise.all([
    pageLiveSteps(db, runId, workflowId, organizationId, only),
    db.getRunStateWithSteps(runId, workflowId),
  ])
  if (!found) return null
  return { record: runRecordView(found.record), steps: runStepsView(live ?? storedOf(found)) }
}

/**
 * A run's live steps for its page; null where they are stored (without a read
 * on an instance with no live-step provider). A provider that can't be read
 * leaves the page its record, and the steps it already shows.
 */
async function pageLiveSteps(
  db: DatabaseAdapter,
  runId: string,
  workflowId: string,
  organizationId: string,
  only?: WorkflowProvider,
): Promise<LiveSteps | null> {
  try {
    return await liveRunSteps(db, runId, workflowId, organizationId, only)
  } catch (error) {
    log.warn('Run steps read failed', { runId, ...errorForLog(error) })
    return { data: [], coalescedInto: {}, notice: STEPS_UNAVAILABLE, unavailable: true }
  }
}

function storedOf(found: Omit<RunStateWithSteps, 'record'>) {
  return {
    data: found.steps,
    coalescedInto: coalescedMembers(parseStepManifest(found.configSnapshot)),
    ...behindWhile(found.endUnconfirmed),
  }
}

/**
 * Stored steps are behind while their run's end is only its own report's:
 * the read that confirms it saves the last of them, so the page asks again.
 */
export function behindWhile(endUnconfirmed: boolean): Pick<LiveSteps, 'behind'> {
  return endUnconfirmed ? { behind: true } : {}
}

/** The record with the provider's steps, or the record and its stored steps in one statement. */
async function viewWith(
  db: DatabaseAdapter,
  runId: string,
  workflowId: string,
  live: LiveSteps | null,
): Promise<RunView | null> {
  if (live) {
    const record = await db.getRunState(runId, workflowId)
    return record && { record: runRecordView(record), steps: runStepsView(live) }
  }
  const found = await db.getRunStateWithSteps(runId, workflowId)
  return found && { record: runRecordView(found.record), steps: runStepsView(storedOf(found)) }
}

function liveStepsFrom(
  target: RunSyncTarget | undefined,
  detail: WorkflowRunDetail | null,
  provider?: Pick<WorkflowProvider, 'liveSteps'>,
): LiveSteps | null {
  if (!target?.connection) return null
  const { liveSteps } = provider ?? resolveProvider(target.connection.provider)
  return liveSteps ? liveStepsOf(liveSteps, target.entry, detail ?? 'gone') : null
}

/** A run's steps as its page lists them: its provider's where they are read live, else as stored. */
export async function runPageSteps(
  db: DatabaseAdapter,
  runId: string,
  workflowId: string,
  organizationId: string,
  only?: WorkflowProvider,
): Promise<RunStepsView> {
  const [live, stored] = await Promise.all([
    pageLiveSteps(db, runId, workflowId, organizationId, only),
    storedSteps(db, runId, workflowId),
  ])
  return runStepsView(live ?? stored)
}

/** One step's output and tries, from its provider for a live step, else as stored; null when it isn't that run's. */
export function runStepExtras(
  db: DatabaseAdapter,
  stepId: string,
  runId: string,
  workflowId: string,
  organizationId: string,
): Promise<RunStepExtras | null> {
  return isLiveStepId(stepId)
    ? liveStepExtras(db, stepId, runId, workflowId, organizationId)
    : db.getRunStepExtras(stepId, runId, workflowId)
}

/** A run's stored steps, and the nodes merged into others, as `GET …/steps` answers them. */
export async function storedSteps(
  db: DatabaseAdapter,
  runId: string,
  workflowId: string,
): Promise<LiveSteps> {
  const { steps, configSnapshot, endUnconfirmed } = await db.listRunSteps(runId, workflowId)
  return {
    data: steps,
    coalescedInto: coalescedMembers(parseStepManifest(configSnapshot)),
    ...behindWhile(endUnconfirmed),
  }
}
