import { nanoid } from 'nanoid'
import { maskIp, type AuditFacts } from '@awaitstep/ir'
import { renderInstanceAuditEvent, type InstanceAuditEventCode } from '@awaitstep/ir/self-host'
import type { InstanceStore } from '@awaitstep/db/self-host'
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
 * Never fails the change it records.
 */
export async function recordInstanceAudit(
  store: Pick<InstanceStore, 'insertAuditEvents'>,
  entry: InstanceAuditEntry,
): Promise<void> {
  try {
    const ip = maskIp(entry.ip ?? null)
    const rendered = renderInstanceAuditEvent(entry.event, entry.facts, { via: 'Dashboard', ip })
    await store.insertAuditEvents({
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
  } catch (err) {
    log.error('Failed to record an instance change', {
      event: entry.event,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
