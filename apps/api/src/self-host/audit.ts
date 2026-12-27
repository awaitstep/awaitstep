import { nanoid } from 'nanoid'
import type { AlertStore } from '@awaitstep/db'
import { INSTANCE_ALERT, hideAddresses, maskIp, type AuditFacts } from '@awaitstep/ir'
import { renderInstanceAuditEvent, type InstanceAuditEventCode } from '@awaitstep/ir/self-host'
import type { InstanceStore } from '@awaitstep/db/self-host'
import { storeAlert } from '../lib/alerts/index.js'
import { createLogger } from '../lib/logger.js'

const log = createLogger('audit')

/** An instance owner's change, or someone becoming an owner. */
export interface InstanceAuditEntry {
  userId: string
  event: InstanceAuditEventCode
  facts: AuditFacts
  /** The client address, masked here; null when none is known. */
  ip?: string | null
}

/**
 * Records an instance change in every organization's log. Never switched off:
 * an owner's change reaches every tenant, turning the audit log off included.
 * With `alerts` the instance's channels are told of it too, at the next pass
 * that sends what is due. Never fails the change it records.
 */
export async function recordInstanceAudit(
  store: Pick<InstanceStore, 'insertAuditEvents'>,
  entry: InstanceAuditEntry,
  alerts?: AlertStore,
): Promise<void> {
  try {
    const ip = maskIp(entry.ip ?? null)
    const rendered = renderInstanceAuditEvent(entry.event, entry.facts, { via: 'Dashboard', ip })
    const actorName = await store.insertAuditEvents({
      idPrefix: `${entry.event}_${nanoid()}`,
      userId: entry.userId,
      event: entry.event,
      kind: rendered.kind,
      action: rendered.action,
      target: rendered.target,
      detail: rendered.detail,
      meta: JSON.stringify(entry.facts),
      ip,
      createdAt: new Date().toISOString(),
    })
    if (alerts) {
      const { action, target, detail } = renderInstanceAuditEvent(entry.event, entry.facts)
      await storeAlert(alerts, {
        kind: INSTANCE_ALERT,
        organizationId: null,
        groupKey: `${INSTANCE_ALERT}:${nanoid()}`,
        facts: {
          actor: hideAddresses(actorName ?? 'Someone'),
          actorType: 'user',
          changes: [
            {
              event: entry.event,
              action,
              target: hideAddresses(target),
              ...(detail && { detail: hideAddresses(detail) }),
            },
          ],
          changeCount: 1,
        },
      })
    }
  } catch (err) {
    log.error('Failed to record an instance change', {
      event: entry.event,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
