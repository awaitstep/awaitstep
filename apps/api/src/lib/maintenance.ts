import type { DatabaseAdapter } from '@awaitstep/db'
import type { ImageStore } from '@awaitstep/storage'
import { purgeExpiredAuditEvents } from './audit.js'
import { createLogger } from './logger.js'
import { recheckConnectionTokens } from './connection-token.js'
import { databaseImageStore, sweepUnreferencedImages } from './images.js'
import { migrateInlineImages } from './image-migration.js'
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
 * The periodic jobs: the audit log's 90-day purge, the Inbox's 30-day purge,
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
): Promise<void> {
  const jobs = {
    // Separate jobs: a migration that keeps failing must not stop the sweep,
    // which also removes the rows a failed migration batch left.
    'image migration': () => migrateInlineImages(db, imageStore, now),
    'image sweep': () => sweepUnreferencedImages(db, imageStore, now),
    'audit purge': () => purgeExpiredAuditEvents(db, now),
    'notification purge': () => purgeExpiredNotifications(db, now),
    'key expiry check': () => notifyExpiringKeys(db, now),
    'quiet runs': () =>
      db.markRunsNotHeardFrom(
        now.getTime() - RUN_QUIET_MS,
        new Date(now.getTime() - RUN_NEVER_HEARD_MS).toISOString(),
        now.toISOString(),
      ),
    // The expiry warnings run after the re-check (a fresh expiry warns in the
    // same tick) but never depend on it: a failed re-check still warns.
    'token checks': async () => {
      await recheckConnectionTokens(db, now).catch((err: unknown) => {
        log.error('token re-check failed', {
          error: err instanceof Error ? err.message : String(err),
        })
      })
      return notifyExpiringConnections(db, now)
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
  intervalMs = 60 * 60 * 1000,
): () => void {
  const tick = () => void runMaintenance(db, new Date(), imageStore)
  tick()
  const timer = setInterval(tick, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  return () => clearInterval(timer)
}
