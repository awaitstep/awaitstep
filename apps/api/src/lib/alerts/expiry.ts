import type { DatabaseAdapter, DueExpiryAlert } from '@awaitstep/db'
import {
  KEY_EXPIRY_LAST_WARNING_MS,
  KEY_EXPIRY_WARNING_MS,
  NOTIFICATION_RETENTION_MS,
  type AlertKind,
} from '@awaitstep/ir'
import type { Alerts, PlaceSlugs, RaisedAlert } from './types.js'

/** Stored at a time. Sending has its own limit, so they are sent together after that. */
const AT_ONCE = 10
/** Warnings one pass raises: the rest wait for the next. */
const PER_PASS = 200

type Expiring = Extract<AlertKind, 'api_key.expiring' | 'connection.token_expiring'>

/**
 * Tells channels of keys or tokens about to expire, a week ahead and once
 * more on the last day. How many.
 */
export async function raiseExpiring(
  db: DatabaseAdapter,
  alerts: Alerts,
  kind: Expiring,
  now = new Date(),
): Promise<number> {
  const at = now.getTime()
  const check = {
    alert: kind,
    now: now.toISOString(),
    warnBefore: new Date(at + KEY_EXPIRY_WARNING_MS).toISOString(),
    lastWarnBefore: new Date(at + KEY_EXPIRY_LAST_WARNING_MS).toISOString(),
    limit: PER_PASS,
  }
  const due = await (kind === 'api_key.expiring'
    ? db.alerts.expiringKeys(check)
    : db.alerts.expiringConnections(check))
  for (let from = 0; from < due.length; from += AT_ONCE) {
    await Promise.all(
      due.slice(from, from + AT_ONCE).map((item) =>
        alerts.store(db, {
          kind,
          organizationId: item.organizationId,
          groupKey: item.groupKey,
          facts: factsOf(alerts, kind, item),
        }),
      ),
    )
  }
  if (due.length > 0) await alerts.sendDue(db)
  return due.length
}

function factsOf(alerts: Alerts, kind: Expiring, item: DueExpiryAlert): RaisedAlert['facts'] {
  const { place } = item
  const at: PlaceSlugs = {
    orgSlug: place.organizationSlug,
    projectSlug: place.projectSlug,
    workspaceSlug: place.workspaceSlug,
  }
  return {
    project: place.projectName ?? undefined,
    workspace: place.workspaceName ?? undefined,
    expiresAt: item.expiresAt,
    lastWarning: item.lastWarning,
    ...(kind === 'api_key.expiring'
      ? { key: item.name, url: alerts.links.keys(at) }
      : { account: item.name, url: alerts.links.connections(at) }),
  }
}

/** Deletes alerts past the Inbox's own 30 days. */
export function purgeExpiredAlerts(db: DatabaseAdapter, now = new Date()): Promise<number> {
  return db.alerts.purge(new Date(now.getTime() - NOTIFICATION_RETENTION_MS).toISOString())
}
