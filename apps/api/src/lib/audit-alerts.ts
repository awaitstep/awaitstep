import type { AuditAlertOptions, AuditAlertRow, DatabaseAdapter } from '@awaitstep/db'
import { AUDIT_ALERT_PREFIX, auditAlertFacts, hideAddresses, isAlertKind } from '@awaitstep/ir'
import type { RunInBackground } from '../types.js'
import type { AlertLinks, Alerts, RaiseAlert } from './alerts/index.js'
import { errorForLog } from './log-error.js'
import { createLogger } from './logger.js'

const log = createLogger('audit')

/** How audit entries reach an organization's channels. */
export interface AuditAlerting {
  raise: RaiseAlert
  links: Pick<AlertLinks, 'auditLog'>
  /** Channels shared by all organizations may take a row its own don't. */
  shared: boolean
}

/** Alerts for what is recorded outside a request (a sign-in), their sending never waited for. */
export function auditAlerting(alerts: Alerts, runInBackground?: RunInBackground): AuditAlerting {
  // Nothing cuts Node off, and a send writes its own failures.
  const later = runInBackground ?? ((work: Promise<unknown>) => void work.catch(() => {}))
  return {
    links: alerts.links,
    shared: alerts.shared ?? false,
    raise: (db, alert) => alerts.raise(db, alert, later),
  }
}

/** What the audit writes are asked for, so they answer which rows a channel takes. */
export const auditAlertOptions = (alerting?: Pick<AuditAlerting, 'shared'>): AuditAlertOptions => ({
  alertPrefix: AUDIT_ALERT_PREFIX,
  every: alerting?.shared,
})

/** Rows that go in one message: one action's, of one organization and one group. */
function together(rows: readonly AuditAlertRow[]): AuditAlertRow[][] {
  const groups = new Map<string, AuditAlertRow[]>()
  for (const row of rows) {
    const key = `${row.organizationId}:${row.kind}`
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return [...groups.values()]
}

/** `value` of the rows when they all share it: where something happened, if it was one place. */
function shared(rows: AuditAlertRow[], value: (row: AuditAlertRow) => string | null) {
  const first = value(rows[0]!)
  return first && rows.every((row) => value(row) === first) ? hideAddresses(first) : undefined
}

/**
 * Tells channels of what one action wrote to the audit log. The action and
 * its entries are done: nothing here fails them.
 */
export async function tellAudit(
  db: DatabaseAdapter,
  alerting: AuditAlerting,
  rows: readonly AuditAlertRow[],
): Promise<void> {
  try {
    await Promise.all(
      together(rows).map(async (group) => {
        const first = group[0]!
        const kind = `${AUDIT_ALERT_PREFIX}${first.kind}`
        if (!isAlertKind(kind)) return
        const project = shared(group, (row) => row.projectName)
        await alerting.raise(db, {
          kind,
          organizationId: first.organizationId,
          // One message per action: nothing is folded into an earlier one.
          groupKey: `${kind}:${first.id}`,
          facts: {
            project,
            workspace: project && shared(group, (row) => row.workspaceName),
            url: alerting.links.auditLog(first.organizationSlug),
            ...auditAlertFacts(group),
          },
        })
      }),
    )
  } catch (error) {
    log.error('Audit events were not sent to channels', errorForLog(error))
  }
}
