import { ProviderUnreadableError, RunGoneError } from '@awaitstep/codegen'
import type { WorkflowProvider } from '@awaitstep/codegen'
import type { ActiveRunForSync, Connection, DatabaseAdapter, RunCheckTimes } from '@awaitstep/db'
import type { AppEmails } from '../types.js'
import { resolveProvider } from './provider-resolver.js'
import { selfReportingProviders } from './provider-registry.js'
import { errorForLog } from './log-error.js'
import { createLogger } from './logger.js'
import {
  closeGoneRun,
  closeUnreachableRun,
  parsedCredentials,
  postponeAccount,
  syncRun,
} from './run-sync.js'

const log = createLogger('run-checks')

/** The most runs one tick takes. */
export const CHECK_LIMIT = 200
/** The most runs being read at once, over the ticks of a loop: past it a tick takes none. */
export const IN_FLIGHT_LIMIT = 3 * CHECK_LIMIT
/** How many of an account's runs are read at once. */
const READS_AT_ONCE = 10
/** This many failed reads, none between them answered, say that the account can't be read. */
const FAILURES_IN_A_ROW = 5
/** A run whose read failed is looked at again by then, however long its next wait was. */
const RETRY_MS = 5 * 60_000
/** An account that can't be read, for no reason it gives, is asked again after this. */
const UNREADABLE_SECONDS = 60

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

/** A run whose workflow reports it, should it not say that it ended. */
const REPORTED_WAITS = [MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR]
const REPORTED_LATER = 6 * HOUR
/** Any other: every tick at first, then less and less. */
const WAITS_BY_AGE = [
  { until: 5 * MINUTE, wait: 4 * SECOND },
  { until: 20 * MINUTE, wait: 30 * SECOND },
  { until: HOUR, wait: 2 * MINUTE },
]
const OLDER_WAIT = 5 * MINUTE

export function runCheckTimes(now: number): RunCheckTimes {
  const at = (ms: number) => new Date(now + ms).toISOString()
  return {
    now: at(0),
    reported: REPORTED_WAITS.map(at),
    reportedLater: at(REPORTED_LATER),
    byAge: WAITS_BY_AGE.map(({ until, wait }) => ({ createdAfter: at(-until), at: at(wait) })),
    older: at(OLDER_WAIT),
  }
}

export interface RunCheckOptions {
  provider?: WorkflowProvider
  limit?: number
  /** Emails a failing workflow's watchers; without it the Inbox alone is told. */
  emails?: AppEmails
  /** What the ticks before are reading still; a loop's own, kept from one tick to the next. */
  inFlight?: InFlight
}

interface InFlight {
  /** None of these accounts' runs is taken. */
  accounts: Set<string>
  runs: number
}

/**
 * One tick: takes the runs that are due, reads each from its provider,
 * updates its status and steps. A run that can't be read is due again later,
 * and an account that can't be read is left alone for a while; neither ends a
 * run.
 */
export async function syncActiveRuns(
  db: DatabaseAdapter,
  options?: RunCheckOptions,
): Promise<void> {
  await Promise.all(await beginChecks(db, options))
}

/** Takes the due runs and begins on them: what it answers with ends, never failing, as each account's are done. */
async function beginChecks(
  db: DatabaseAdapter,
  options?: RunCheckOptions,
): Promise<Promise<void>[]> {
  const inFlight = options?.inFlight
  const limit = Math.min(options?.limit ?? CHECK_LIMIT, IN_FLIGHT_LIMIT - (inFlight?.runs ?? 0))
  if (limit <= 0) return []
  // The runs and their accounts together; each account decrypted once.
  const due = await db.claimDueRuns(
    runCheckTimes(Date.now()),
    limit,
    // With a provider handed in (a test's), every run is its to answer for.
    options?.provider ? [] : selfReportingProviders(),
    inFlight ? [...inFlight.accounts] : [],
  )
  const byAccount = new Map<string, { connection: Connection; entries: ActiveRunForSync[] }>()
  const unreachable: ActiveRunForSync[] = []
  for (const { entry, connection } of due) {
    if (!entry.run.instanceId) continue
    // Its account was deleted, or isn't its workflow's organization's any more (a moved
    // project): nothing can reach the run again.
    if (!connection) {
      unreachable.push(entry)
      continue
    }
    const group = byAccount.get(connection.id) ?? { connection, entries: [] }
    group.entries.push(entry)
    byAccount.set(connection.id, group)
  }
  return [
    // Each close is its own guarded statement; they need not wait on one another.
    ...unreachable.map((entry) =>
      closeUnreachableRun(db, entry).catch((err) => failedRead(entry, err)),
    ),
    // One account's failing is its own; within a tick, none waits on another.
    ...[...byAccount.values()].map(({ connection, entries }) => {
      if (inFlight) {
        inFlight.accounts.add(connection.id)
        inFlight.runs += entries.length
      }
      return checkAccount(db, connection, entries, options)
        .catch((err) =>
          log.warn('Checking an account’s runs failed', {
            connectionId: connection.id,
            ...errorForLog(err),
          }),
        )
        .finally(() => {
          if (!inFlight) return
          inFlight.accounts.delete(connection.id)
          inFlight.runs -= entries.length
        })
    }),
  ]
}

async function checkAccount(
  db: DatabaseAdapter,
  connection: Connection,
  entries: ActiveRunForSync[],
  options?: RunCheckOptions,
): Promise<void> {
  const provider = options?.provider ?? resolveProvider(connection.provider)
  if (!provider.getRunDetail) return
  const credentials = parsedCredentials(connection.credentials)
  const left = [...entries]
  const failed: string[] = []
  let inARow = 0
  let unreadableFor: number | null = null

  const readOn = async () => {
    for (;;) {
      const entry = unreadableFor === null ? left.shift() : undefined
      if (!entry) return
      try {
        await syncRun(db, provider, connection.provider, credentials, entry, options?.emails)
        inARow = 0
      } catch (err) {
        if (err instanceof RunGoneError) {
          inARow = 0
          await closeGoneRun(db, entry, err).catch((closing) => failedRead(entry, closing))
          continue
        }
        failedRead(entry, err)
        failed.push(entry.run.id)
        inARow++
        if (err instanceof ProviderUnreadableError) unreadableFor = err.retryAfterSeconds
        else if (inARow >= FAILURES_IN_A_ROW) unreadableFor ??= UNREADABLE_SECONDS
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(READS_AT_ONCE, entries.length) }, readOn))
  if (unreadableFor === null) {
    if (failed.length > 0) {
      await db.bringRunChecksForward(failed, new Date(Date.now() + RETRY_MS).toISOString())
    }
    return
  }
  await postponeAccount(db, connection.id, unreadableFor, {
    unread: left.map((entry) => entry.run.id),
    failed,
  })
}

function failedRead(entry: ActiveRunForSync, err: unknown): void {
  log.warn('Run sync failed', { runId: entry.run.id, ...errorForLog(err) })
}

/**
 * Interval driver for long-lived Node processes. A tick takes the due runs
 * of every account but those the ticks before are reading still: a slow
 * account holds up its own runs and no other's, and no run is read twice.
 * Past `IN_FLIGHT_LIMIT` runs being read, a tick waits.
 */
export function startRunSyncLoop(
  db: DatabaseAdapter,
  intervalMs: number,
  options?: RunCheckOptions,
): () => void {
  const inFlight: InFlight = { accounts: new Set(), runs: 0 }
  let taking = false
  const timer = setInterval(() => {
    if (taking) return
    taking = true
    beginChecks(db, { ...options, inFlight })
      .catch((err) => {
        log.error('Run sync tick failed', errorForLog(err))
      })
      .finally(() => {
        taking = false
      })
  }, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  return () => clearInterval(timer)
}
