import { TERMINAL_RUN_STATUSES } from '@awaitstep/db'
import { RunGoneError } from '@awaitstep/codegen'
import type { ProviderConfig, WorkflowProvider, WorkflowRunDetail } from '@awaitstep/codegen'
import type { ActiveRunForSync, DatabaseAdapter, RunSyncTarget } from '@awaitstep/db'
import type { AppEmails } from '../types.js'
import { resolveProvider } from './provider-resolver.js'
import { endUnconfirmed, saveRunDetail } from './run-detail-save.js'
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
  /** Told whether the read left the run's end waiting on another (`saveRunDetail`'s answer). */
  onSaved?(endPending: boolean): void
  /** The last read of the run there will be: an end it has is confirmed even without its steps. */
  endWithoutSteps?: boolean
}

/**
 * Reconciles one run on demand (the live stream's tick, the read after its end). Returns the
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
    return await syncRun(db, provider, connection.provider, credentials, entry, options)
  } catch (err) {
    if (!(err instanceof RunGoneError)) throw err
    if (tooYoung(entry)) options?.onNotYet?.()
    else await closeGoneRun(db, entry, err)
    return null
  }
}

function parsedCredentials(credentials: string): Record<string, string> {
  try {
    return JSON.parse(credentials) as Record<string, string>
  } catch {
    // Not the parser's words: they quote the credentials, and this reaches logs and the viewer.
    throw new Error("The connection's credentials could not be read")
  }
}

const TERMINAL = new Set<string>(TERMINAL_RUN_STATUSES)

/**
 * Runs that ended already: a gone answer about them changes nothing. One
 * whose end is only its own report's has not: its provider has yet to say.
 */
function ended(entry: ActiveRunForSync): boolean {
  return TERMINAL.has(entry.run.status) && !endUnconfirmed(entry)
}

/** A run younger than this may not be known to the provider yet: a gone answer waits. */
const GONE_GRACE_MS = 60_000

/**
 * The provider no longer has the run (its workflow was taken down or deleted
 * there, or the instance's records were cleared): it can never move again,
 * so it is closed as errored, with the reason. Only a run that hasn't ended
 * or whose end the provider never confirmed; moved only from the status this
 * sync read. No run-failed notice — nothing ran and failed on its own account.
 */
async function closeGoneRun(
  db: DatabaseAdapter,
  entry: ActiveRunForSync,
  err: RunGoneError,
  now = Date.now(),
): Promise<void> {
  const { run } = entry
  if (ended(entry)) return
  const moved = await db.updateRunFromStatus(run.id, run.status, {
    status: 'errored',
    error: JSON.stringify({ name: err.name, message: err.message }),
    updatedAt: new Date(now).toISOString(),
  })
  if (moved) log.info('Closed a run its provider no longer has', { runId: run.id })
}

function tooYoung(entry: ActiveRunForSync, now = Date.now()): boolean {
  return !ended(entry) && now - Date.parse(entry.run.createdAt) < GONE_GRACE_MS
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
async function syncRun(
  db: DatabaseAdapter,
  provider: WorkflowProvider,
  providerName: string,
  credentials: Record<string, string>,
  entry: ActiveRunForSync,
  options?: RunSyncOptions,
): Promise<WorkflowRunDetail> {
  const config = runProviderConfig(providerName, credentials, entry)
  const detail = await provider.getRunDetail!(entry.run.instanceId, config)
  const endPending = await saveRunDetail(db, entry, detail, options?.emails, {
    endWithoutSteps: options?.endWithoutSteps,
  })
  options?.onSaved?.(endPending)
  return detail
}
