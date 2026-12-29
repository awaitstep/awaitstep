import type { DatabaseAdapter } from '@awaitstep/db'
import type { ImageStore } from '@awaitstep/storage'
import { purgeExpiredAuditEvents } from './audit.js'
import { createLogger } from './logger.js'
import { deriveConnectionFacts } from './connection-facts-pass.js'
import { recheckConnectionTokens } from './connection-token.js'
import { databaseImageStore, sweepUnreferencedImages } from './images.js'
import { migrateInlineImages } from './image-migration.js'
import { purgeExpiredAlerts, raiseExpiring, type Alerts } from './alerts/index.js'
import {
  notifyExpiringConnections,
  notifyExpiringKeys,
  purgeExpiredNotifications,
} from './notify.js'

const log = createLogger('maintenance')

/**
 * A run its own tracker reports is marked as having stopped reporting once the tracker has said nothing for
 * this long. A tracker looks at a run it follows at least every day and a half, however long the run waits,
 * and says so each time: several of those with nothing heard is a tracker that is gone.
 */
export const RUN_QUIET_MS = 7 * 24 * 60 * 60_000

/**
 * A run its tracker has never delivered is lost after this long: a tracker's first word comes within
 * seconds of the start, so one still unheard from is on a deploy that cannot reach this app, or on one
 * from before deploys carried a tracker.
 */
export const RUN_NEVER_HEARD_MS = 60 * 60_000

/**
 * How long a run that is over is kept, with its steps, unless the operator says otherwise
 * (`RUN_RETENTION_DAYS`). As long as the audit log.
 */
export const RUN_RETENTION_DAYS = 90

/** How many days what the Assistant used is kept, unless the entry point says otherwise. As long as the audit log. */
export const ASSISTANT_USAGE_DAYS_KEPT = 90
/**
 * How long a chat nobody writes in keeps what was looked up and done in it: by
 * far the most of what it holds, and out of date by then. Its words stay.
 */
const ASSISTANT_WORK_DAYS_KEPT = 7
/** Chats let go of in one unit, few since one may be long, and units a tick. */
const ASSISTANT_TRIM_BATCH = 10
const ASSISTANT_TRIM_BATCHES = 100

/** Runs one purge statement deletes. Their steps go with them: a run may hold thousands. */
const RUN_PURGE_BATCH = 100
/** Statements one tick runs: 20,000 runs an hour, more than a workflow at its cap adds. */
const RUN_PURGE_BATCHES = 200
/** No tick purges for longer than this: the other jobs, and the hour's other work, share the database. */
const RUN_PURGE_BUDGET_MS = 20_000

export interface MaintenanceOptions {
  /** Days a run that is over is kept; `RUN_RETENTION_DAYS` when unset, and 0 keeps them for good. */
  runRetentionDays?: number
  /** Days what the Assistant used is kept; `ASSISTANT_USAGE_DAYS_KEPT` when unset, and 0 keeps it for good. */
  assistantUsageDays?: number
  /** Days an idle chat with the Assistant keeps its work; `ASSISTANT_WORK_DAYS_KEPT` when unset, and 0 keeps it for good. */
  assistantWorkDays?: number
  /** Tells channels of keys and tokens about to expire, and of tokens found dead; nobody when absent. */
  alerts?: Alerts
}

/**
 * The maintenance settings an operator sets. The caller supplies the environment (`process.env` from a
 * Node entry, the bindings from the Worker). `RUN_RETENTION_DAYS`: a number of days, or 0 to keep runs for
 * good; anything else (unset, empty, negative, not a number) leaves the default.
 */
export function maintenanceOptionsFromEnv(
  env: Record<string, string | undefined>,
): Pick<MaintenanceOptions, 'runRetentionDays'> {
  // A Worker's var may be a number (`"RUN_RETENTION_DAYS": 30` in wrangler's `vars`), whatever its type says.
  const raw = String(env['RUN_RETENTION_DAYS'] ?? '').trim()
  if (!raw) return {}
  const days = Number(raw)
  return Number.isFinite(days) && days >= 0 ? { runRetentionDays: days } : {}
}

/**
 * Deletes the runs that ended longer ago than they are kept, oldest first, a batch at a time: nothing else
 * ever removed a run, so the table grew for as long as workflows ran. Bounded a tick; what is left waits
 * for the next. A batch that fails (one run's steps can be more than a statement may delete beside a
 * hundred others) is tried a run at a time, and a run that still cannot be deleted is passed over: the
 * oldest run is the first of every batch, so it would otherwise stop the purge for good. How many went.
 */
export async function purgeOldRuns(
  db: DatabaseAdapter,
  now = new Date(),
  days = RUN_RETENTION_DAYS,
): Promise<number> {
  if (!(days > 0)) return 0
  const before = new Date(now.getTime() - days * 24 * 60 * 60_000).toISOString()
  const until = Date.now() + RUN_PURGE_BUDGET_MS
  let size = RUN_PURGE_BATCH
  let gone = 0
  let stuck = 0
  let lastError: unknown
  for (let batch = 0; batch < RUN_PURGE_BATCHES && Date.now() < until; batch++) {
    let purged: number
    try {
      purged = await db.purgeRuns(before, size, stuck)
    } catch (err) {
      if (size === 1) {
        stuck++
        lastError = err
      }
      size = 1
      continue
    }
    gone += purged
    if (purged < size) break
  }
  // After the rest went: the job is reported as failed, so the runs left behind are not silent.
  if (stuck > 0) {
    throw new Error(`${stuck} old run(s) could not be deleted (${gone} were)`, { cause: lastError })
  }
  return gone
}

/**
 * The periodic jobs: the audit log's 90-day purge, the Inbox's 30-day purge, the purge of runs that ended
 * longer ago than they are kept, of what the Assistant used and of sign-in links that ran out,
 * warnings for keys about to expire, the runs whose trackers went quiet, and the Cloudflare tokens: a daily
 * re-check, then warnings for those about to expire (after the re-check, so
 * a fresh expiry warns in the same tick). Images: inline ones still to move
 * into the store, then the ones nobody names. One failing never stops the
 * others.
 */
export async function runMaintenance(
  db: DatabaseAdapter,
  now = new Date(),
  imageStore: ImageStore = databaseImageStore(db),
  options: MaintenanceOptions = {},
): Promise<void> {
  const {
    alerts,
    assistantUsageDays = ASSISTANT_USAGE_DAYS_KEPT,
    assistantWorkDays = ASSISTANT_WORK_DAYS_KEPT,
  } = options
  const jobs = {
    // Separate jobs: a migration that keeps failing must not stop the sweep,
    // which also removes the rows a failed migration batch left.
    'image migration': () => migrateInlineImages(db, imageStore, now),
    'image sweep': () => sweepUnreferencedImages(db, imageStore, now),
    'audit purge': () => purgeExpiredAuditEvents(db, now),
    'notification purge': () => purgeExpiredNotifications(db, now),
    'alert purge': () => purgeExpiredAlerts(db, now, alerts),
    'run purge': () => purgeOldRuns(db, now, options.runRetentionDays),
    'Assistant usage purge': async () => {
      if (!(assistantUsageDays > 0)) return
      const first = new Date(now.getTime() - (assistantUsageDays - 1) * 24 * 60 * 60_000)
      await db.assistantUsage.purge(first.toISOString().slice(0, 10))
    },
    'Assistant chats trim': async () => {
      if (!(assistantWorkDays > 0)) return
      const before = new Date(now.getTime() - assistantWorkDays * 24 * 60 * 60_000).toISOString()
      for (let batch = 0; batch < ASSISTANT_TRIM_BATCHES; batch++) {
        if ((await db.assistantChats.trim(before, ASSISTANT_TRIM_BATCH)) === 0) break
      }
    },
    // A day past their end: nothing reads one that has run out, and each sign-in link asked for wrote one.
    'sign-in link purge': () =>
      db.purgeExpiredVerifications(new Date(now.getTime() - 24 * 60 * 60_000).toISOString()),
    // Agent apps' tokens once they ran out: every refresh writes new rows.
    'agent token purge': () => db.purgeExpiredOAuthTokens(now.toISOString()),
    // Agent apps registered a day ago or more that no one approved: anyone may register one.
    'agent app purge': () =>
      db.purgeUnusedOAuthClients(new Date(now.getTime() - 24 * 60 * 60_000).toISOString()),
    'key expiry check': () => notifyExpiringKeys(db, now),
    'key expiry alerts': async () => alerts && raiseExpiring(db, alerts, 'api_key.expiring', now),
    'quiet runs': () =>
      db.markRunsNotHeardFrom(
        now.getTime() - RUN_QUIET_MS,
        new Date(now.getTime() - RUN_NEVER_HEARD_MS).toISOString(),
        now.toISOString(),
      ),
    'connection facts': () => deriveConnectionFacts(db),
    // The expiry warnings run after the re-check (a fresh expiry warns in the
    // same tick) but never depend on it: a failed re-check still warns.
    'token checks': async () => {
      await recheckConnectionTokens(db, now, alerts).catch((err: unknown) => {
        log.error('token re-check failed', {
          error: err instanceof Error ? err.message : String(err),
        })
      })
      // Beside each other: a failed Inbox write still tells the channels.
      await Promise.all([
        notifyExpiringConnections(db, now),
        alerts && raiseExpiring(db, alerts, 'connection.token_expiring', now),
      ])
    },
  }
  const results = await Promise.allSettled(Object.values(jobs).map((job) => job()))
  results.forEach((result, i) => {
    if (result.status === 'rejected') {
      log.error(`${Object.keys(jobs)[i]} failed`, {
        error: result.reason instanceof Error ? result.reason.message : String(result.reason),
      })
    }
  })
}

/** Hourly, and once at start, for long-lived Node processes (the Worker's cron runs it there). */
export function startMaintenanceLoop(
  db: DatabaseAdapter,
  imageStore: ImageStore,
  options: MaintenanceOptions = {},
  intervalMs = 60 * 60 * 1000,
): () => void {
  const tick = () => void runMaintenance(db, new Date(), imageStore, options)
  tick()
  const timer = setInterval(tick, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  return () => clearInterval(timer)
}
