import type { AuditSwitch } from '../../lib/audit.js'
import type { AppExtension } from '../../types.js'

/** An app that records audit events, as every install does by default. */
export const AUDIT_ON: AuditSwitch = { auditOn: async () => true }

/** An app whose audit log was turned off. */
export const AUDIT_OFF: AuditSwitch = { auditOn: async () => false }

/** An extension whose audit switch a test flips, as an owner's setting would. */
export function auditSwitchExtension(): {
  extension: AppExtension
  switch: AuditSwitch
  turnOff(): void
} {
  let on = true
  const auditSwitch: AuditSwitch = { auditOn: async () => on }
  return {
    extension: { id: 'audit-switch', settings: auditSwitch },
    switch: auditSwitch,
    turnOff: () => {
      on = false
    },
  }
}
