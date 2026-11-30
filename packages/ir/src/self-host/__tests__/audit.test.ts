import { describe, expect, it } from 'vitest'
import {
  INSTANCE_AUDIT_EVENTS,
  renderInstanceAuditEvent,
  type InstanceAuditEventCode,
} from '../audit.js'

describe('instance audit events', () => {
  it('words an owner’s change to the instance, with what changed', () => {
    expect(
      renderInstanceAuditEvent('instance.update', { name: '', change: 'Audit log: off' }),
    ).toEqual({
      kind: 'danger',
      action: 'changed the instance settings of',
      target: 'this instance',
      detail: 'Audit log: off',
    })
  })

  it.each([
    ['instance.update', 'this instance'],
    ['instance.owner_join', 'this instance'],
    ['instance.owner_add', 'Ama'],
    ['instance.owner_remove', 'Ama'],
    ['instance.owner_invite', 'Ama'],
    ['instance.owner_invite_withdraw', 'Ama'],
  ] as const)('%s reads with the target %s', (code, target) => {
    const row = renderInstanceAuditEvent(code, { name: 'Ama' }, { via: 'Dashboard' })
    expect(row.action.length).toBeGreaterThan(0)
    expect(row.target).toBe(target)
  })

  it('covers every instance event', () => {
    expect(Object.keys(INSTANCE_AUDIT_EVENTS).sort()).toEqual(
      (
        [
          'instance.owner_add',
          'instance.owner_invite',
          'instance.owner_invite_withdraw',
          'instance.owner_join',
          'instance.owner_remove',
          'instance.update',
        ] satisfies InstanceAuditEventCode[]
      ).sort(),
    )
  })
})
