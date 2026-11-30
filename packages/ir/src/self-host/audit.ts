// A self-hosted install's own audit events: an instance owner's changes,
// written to the log of every organization on the install. Cloud has no
// install of its own, so none of these exist there.

import {
  renderAuditEntry,
  type AuditEntry,
  type AuditFacts,
  type RenderedAuditEvent,
} from '../audit.js'

const fixed = (text: string) => () => text

const thisInstance = () => 'this instance'

/** Every instance event the log records, by code. */
export const INSTANCE_AUDIT_EVENTS = {
  'instance.update': {
    kind: 'danger',
    action: fixed('changed the instance settings of'),
    target: thisInstance,
    detail: (f) => f.change,
  },
  'instance.owner_add': { kind: 'access', action: fixed('gave instance owner rights to') },
  'instance.owner_remove': { kind: 'access', action: fixed('took instance owner rights from') },
  'instance.owner_invite': { kind: 'access', action: fixed('sent an instance owner invite to') },
  'instance.owner_invite_withdraw': {
    kind: 'access',
    action: fixed('withdrew the instance owner invite for'),
  },
  'instance.owner_join': {
    kind: 'access',
    action: fixed('became an instance owner of'),
    target: thisInstance,
    detail: (f) => f.reason,
  },
} as const satisfies Record<string, AuditEntry>

export type InstanceAuditEventCode = keyof typeof INSTANCE_AUDIT_EVENTS

/** The row's words for an instance event, as `renderAuditEvent` writes core ones. */
export function renderInstanceAuditEvent(
  code: InstanceAuditEventCode,
  facts: AuditFacts,
  context: { via?: string; ip?: string | null } = {},
): RenderedAuditEvent {
  return renderAuditEntry(INSTANCE_AUDIT_EVENTS[code], facts, context)
}
