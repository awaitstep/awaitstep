import { nanoid } from 'nanoid'
import { TERMINAL_RUN_STATUSES } from '@awaitstep/db'
import { resolveStepNode, ProviderUnreadableError, RunGoneError } from '@awaitstep/codegen'
import type { ProviderConfig, WorkflowProvider, WorkflowRunDetail } from '@awaitstep/codegen'
import type {
  ActiveRunForSync,
  DatabaseAdapter,
  RunSyncTarget,
  UpsertRunStepData,
} from '@awaitstep/db'
import type { AppEmails } from '../types.js'
import { tellRunFailed } from './run-failure.js'
import { resolveProvider } from './provider-resolver.js'
import { parseStepManifest } from './step-manifest.js'
import { createLogger } from './logger.js'

const log = createLogger('run-sync')

export interface RunSyncOptions {
  provider?: WorkflowProvider
  /** Emails a failing workflow's watchers; without it the Inbox alone is told. */
  emails?: AppEmails
  /** Handed the run and its account as `syncRunById` read them, before the provider is asked. */
  onTarget?(target: RunSyncTarget): void
  /**
   * Told when the provider doesn't have a run too young to be sure of: it may
   * have it yet. `null` is returned, and the run left as it is.
   */
  onNotYet?(): void
}

/**
 * Reconciles one run on demand (the live stream's tick). Returns the
 * provider detail so the caller can diff it, or null when there is nothing
 * more to read: the run has no connection to reach the provider through, or
 * the provider no longer has it (closed here when it hadn't ended).
 */
export async function syncRunById(
  db: DatabaseAdapter,
  runId: string,
  workflowId: string,
  organizationId: string,
  options?: RunSyncOptions,
): Promise<WorkflowRunDetail | null> {
  // The run and its account in one read; the account only when it is the organization's.
  const found = await db.getRunForSyncWithAccount(runId, workflowId, organizationId)
  if (found) options?.onTarget?.(found)
  if (!found?.entry.run.connectionId || !found.entry.run.instanceId) return null
  const { entry, connection } = found
  if (!connection) return null
  const provider = options?.provider ?? resolveProvider(connection.provider)
  if (!provider.getRunDetail) return null
  const credentials = parsedCredentials(connection.credentials)
  try {
    return await syncRun(db, provider, connection.provider, credentials, entry, options?.emails)
  } catch (err) {
    // The account, not this run: its other runs needn't each find out.
    if (err instanceof ProviderUnreadableError && !TERMINAL.has(entry.run.status)) {
      await postponeAccount(db, connection.id, err.retryAfterSeconds)
    }
    if (!(err instanceof RunGoneError)) throw err
    if (tooYoung(entry.run)) options?.onNotYet?.()
    else await closeGoneRun(db, entry, err)
    return null
  }
}

/** A run whose read failed waits this much longer than the account's others, so it can't keep them from theirs. */
const FAILED_WAITS_SECONDS = 30

/** Leaves an account's runs alone for a while; the looks that were not had are given back. */
export async function postponeAccount(
  db: DatabaseAdapter,
  connectionId: string,
  seconds: number,
  taken: { unread: string[]; failed: string[] } = { unread: [], failed: [] },
): Promise<void> {
  log.warn('An account can’t be read; its runs are left for a while', { connectionId, seconds })
  const after = (wait: number) => new Date(Date.now() + wait * 1_000).toISOString()
  await db.postponeRunChecks(connectionId, {
    ...taken,
    until: after(seconds),
    failedUntil: after(seconds + FAILED_WAITS_SECONDS),
  })
}

export function parsedCredentials(credentials: string): Record<string, string> {
  try {
    return JSON.parse(credentials) as Record<string, string>
  } catch {
    // Not the parser's words: they quote the credentials, and this reaches logs and the viewer.
    throw new Error("The connection's credentials could not be read")
  }
}

/** Runs that ended already: a gone answer about them changes nothing. */
const TERMINAL = new Set<string>(TERMINAL_RUN_STATUSES)

/** A run younger than this may not be known to the provider yet: a gone answer waits. */
const GONE_GRACE_MS = 60_000

/**
 * The provider no longer has the run (its workflow was taken down or deleted
 * there, or the instance's records were cleared): it can never move again,
 * so it is closed as errored, with the reason, instead of being asked about
 * every tick. Only a run that hasn't ended, and is old enough for the
 * provider to have known it; moved only from the status this sync read. No
 * run-failed notice — nothing ran and failed on its own account.
 */
export async function closeGoneRun(
  db: DatabaseAdapter,
  entry: ActiveRunForSync,
  err: RunGoneError,
): Promise<void> {
  await closeRun(db, entry, { name: err.name, message: err.message })
}

/** Why a run whose account can't be reached any more was closed. */
const ACCOUNT_GONE = {
  name: 'AccountGone',
  message: 'The account this run used is no longer available.',
}

/** Closes a run whose account can't be reached any more. */
export async function closeUnreachableRun(
  db: DatabaseAdapter,
  entry: ActiveRunForSync,
): Promise<void> {
  await closeRun(db, entry, ACCOUNT_GONE)
}

function tooYoung(run: { status: string; createdAt: string }, now = Date.now()): boolean {
  return !TERMINAL.has(run.status) && now - Date.parse(run.createdAt) < GONE_GRACE_MS
}

/** Closes a run that can't be followed any more as errored, with why — under the guards above. */
async function closeRun(
  db: DatabaseAdapter,
  entry: ActiveRunForSync,
  reason: { name: string; message: string },
  now = Date.now(),
): Promise<void> {
  const { run } = entry
  if (TERMINAL.has(run.status)) return
  if (tooYoung(run, now)) {
    // Looked at again as soon as it is old enough, not at its next wait.
    const oldEnough = new Date(Date.parse(run.createdAt) + GONE_GRACE_MS).toISOString()
    await db.bringRunChecksForward([run.id], oldEnough)
    return
  }
  const moved = await db.updateRunFromStatus(run.id, run.status, {
    status: 'errored',
    error: JSON.stringify(reason),
    updatedAt: new Date(now).toISOString(),
  })
  if (moved)
    log.info('Closed a run that can no longer be followed', { runId: run.id, reason: reason.name })
}

/** How the provider is asked about one run: its account, and the name it knows the workflow by. */
export function runProviderConfig(
  providerName: string,
  credentials: Record<string, string>,
  entry: Pick<ActiveRunForSync, 'deployedName' | 'workflowName'>,
): ProviderConfig {
  return {
    provider: providerName,
    credentials,
    options: { workflowName: entry.deployedName ?? entry.workflowName },
  }
}

/** Reads one run from its provider, and records what it says. */
export async function syncRun(
  db: DatabaseAdapter,
  provider: WorkflowProvider,
  providerName: string,
  credentials: Record<string, string>,
  entry: ActiveRunForSync,
  emails?: AppEmails,
): Promise<WorkflowRunDetail> {
  const { run } = entry
  const config = runProviderConfig(providerName, credentials, entry)
  const detail = await provider.getRunDetail!(run.instanceId, config)

  const updates: { status?: string; output?: string; error?: string } = {}
  if (detail.status !== 'unknown' && detail.status !== run.status) updates.status = detail.status
  const output =
    detail.output === undefined || detail.output === null ? null : JSON.stringify(detail.output)
  const error = detail.error ? JSON.stringify(detail.error) : null
  if (output !== null && output !== run.output) updates.output = output
  if (error !== null && error !== run.error) updates.error = error
  let failed = false
  if (updates.status) {
    // Moved only from the status this sync read: of two syncs seeing the
    // same change (the tick and a live stream), one moves it and tells.
    const moved = await db.updateRunFromStatus(run.id, run.status, {
      ...updates,
      status: updates.status,
      ...(detail.endedAt && { updatedAt: detail.endedAt }),
    })
    failed = moved && updates.status === 'errored'
  } else if (Object.keys(updates).length > 0) {
    await db.updateRun(run.id, {
      ...updates,
      ...(detail.endedAt && { updatedAt: detail.endedAt }),
    })
  }

  // Neither waits on the other: an ended run isn’t read again, and telling can be slow.
  const after = await Promise.allSettled([
    storeSteps(db, provider, entry, detail),
    failed && tellFailed(db, entry, detail, emails),
  ])
  for (const done of after) if (done.status === 'rejected') throw done.reason
  return detail
}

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
