import type { AuditSwitch } from '../../lib/audit.js'

/** An instance that records audit events, as every install does by default. */
export const AUDIT_ON: AuditSwitch = { auditOn: async () => true }

/** An instance whose owner turned the audit log off. */
export const AUDIT_OFF: AuditSwitch = { auditOn: async () => false }
