import { describe, expect, it } from 'vitest'
import {
  AUDIT_EVENTS,
  auditText,
  describeKeyGrid,
  isAuditEventCode,
  maskIp,
  renderAuditEvent,
  verifyLockSeconds,
  verifyLockout,
  type AuditEventCode,
} from '../audit.js'

describe('renderAuditEvent', () => {
  it('reads as the board’s blocked deletion, with the address last', () => {
    expect(
      renderAuditEvent(
        'workspace.delete.blocked',
        { name: 'IT', reason: 'Turn off the deletion lock first' },
        { ip: '81.2.69.x' },
      ),
    ).toEqual({
      kind: 'danger',
      action: 'tried to delete the workspace',
      target: 'IT',
      detail: 'Blocked by the deletion lock · 81.2.69.x',
    })
  })

  it('puts the version on a deploy’s target and says how it was made', () => {
    expect(
      renderAuditEvent(
        'workflow.deploy',
        { name: 'Lead enrichment', version: 12 },
        { via: 'Project access key …a71d' },
      ),
    ).toEqual({
      kind: 'deploy',
      action: 'deployed',
      target: 'Lead enrichment v12',
      detail: 'Project access key …a71d',
    })
  })

  it('says a deploy was cancelled, with its version and account', () => {
    expect(
      renderAuditEvent('workflow.deploy_cancel', {
        name: 'Lead enrichment',
        version: 13,
        provider: 'Acme production',
      }),
    ).toEqual({
      kind: 'deploy',
      action: 'cancelled the deploy of',
      target: 'Lead enrichment v13',
      detail: 'Acme production',
    })
  })

  it('strips controls and direction overrides from chosen text, and bounds it', () => {
    expect(auditText('Ev\u202Eil\u0000 name\n')).toBe('Evil name')
    expect(auditText('x'.repeat(500))).toHaveLength(200)
    expect(
      renderAuditEvent('connection.create', { name: 'Prod\u202E', provider: 'cloud\u0007flare' })
        .detail,
    ).toBe('Cloudflare')
    expect(renderAuditEvent('workflow.delete', { name: 'y'.repeat(300) }).target).toHaveLength(200)
  })

  it('says what blocked a refused deletion', () => {
    expect(
      renderAuditEvent('project.delete.blocked', { name: 'P', reason: 'Sales is locked' }).detail,
    ).toBe('Blocked: Sales is locked')
  })

  it('says a locked live version stopped a workflow delete or take down', () => {
    expect(
      renderAuditEvent('workflow.delete.blocked', {
        name: 'Lead enrichment',
        reason: 'A live version is locked',
      }),
    ).toEqual({
      kind: 'danger',
      action: 'tried to delete the workflow',
      target: 'Lead enrichment',
      detail: 'Blocked: A live version is locked',
    })
    expect(
      renderAuditEvent('workflow.takedown.blocked', {
        name: 'Lead enrichment',
        version: 3,
        provider: 'Production',
        reason: 'Its live version is locked',
      }),
    ).toEqual({
      kind: 'danger',
      action: 'tried to take down',
      target: 'Lead enrichment v3',
      detail: 'Production · Blocked: Its live version is locked',
    })
  })

  // The person's own account events read "… their account" whatever the name.
  const ACCOUNT_EVENTS: readonly AuditEventCode[] = [
    'account.method_connect',
    'account.method_disconnect',
    'session.revoke',
    'account.export',
    'account.delete',
    'account.authenticator_on',
    'account.authenticator_off',
    'account.passkey_add',
    'account.passkey_remove',
  ]
  function fixedTarget(code: AuditEventCode): string {
    return ACCOUNT_EVENTS.includes(code) ? 'their account' : 'Target'
  }

  it('renders every catalogued event with an action and its target', () => {
    for (const code of Object.keys(AUDIT_EVENTS) as AuditEventCode[]) {
      const row = renderAuditEvent(code, { name: 'Target' })
      expect(row.action.length, code).toBeGreaterThan(0)
      expect(row.target, code).toContain(fixedTarget(code))
    }
  })

  it('has no event of a self-hosted install’s own: those live in ir/self-host', () => {
    expect(Object.keys(AUDIT_EVENTS).filter((code) => code.startsWith('instance.'))).toEqual([])
  })

  it('never names an unknown provider', () => {
    expect(renderAuditEvent('account.method_connect', { name: '', provider: 'x' }).action).toBe(
      'connected a sign-in method to',
    )
  })

  it('knows its own codes and nothing else', () => {
    expect(isAuditEventCode('workspace.delete')).toBe(true)
    expect(isAuditEventCode('toString')).toBe(false)
    expect(isAuditEventCode('workspace.explode')).toBe(false)
  })
})

describe('describeKeyGrid', () => {
  it('groups resources that share their actions', () => {
    expect(
      describeKeyGrid({ workflows: ['read', 'write'], runs: ['read'], variables: ['read'] }),
    ).toBe('read, write on Workflows · read on Runs, Variables')
    expect(describeKeyGrid({ audit: ['read'], projects: [] })).toBe('read on Audit log')
    expect(describeKeyGrid({})).toBe('')
  })
})

describe('maskIp', () => {
  it.each([
    ['81.2.69.142', '81.2.69.x'],
    ['::ffff:203.0.113.9', '203.0.113.x'],
    ['2001:db8:85a3::8a2e:370:7334', '2001:db8:85a3::x'],
    ['2001:0db8:0000:0000:0000:0000:0000:0001', '2001:db8:0::x'],
    ['::1', '0:0:0::x'],
    ['fe80::1%eth0', 'fe80:0:0::x'],
  ])('%s → %s', (address, masked) => {
    expect(maskIp(address)).toBe(masked)
  })

  it.each(['', '  ', 'unknown', '300.1.1.1', '1.2.3', '1:2:3', 'a::b::c', null, undefined])(
    'refuses %s',
    (address) => {
      expect(maskIp(address)).toBeNull()
    },
  )
})

describe('token-check lockout', () => {
  it('waits nothing for three failures, then 30 s doubling to a 5 min cap', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 50].map(verifyLockSeconds)).toEqual([
      0, 0, 0, 0, 30, 60, 120, 240, 300, 300, 300,
    ])
  })

  it('locks from the last failure until the wait runs out', () => {
    const last = new Date('2026-10-30T10:00:00Z')
    expect(verifyLockout(3, last, new Date('2026-10-30T10:00:01Z'))).toBeNull()
    expect(verifyLockout(4, last, new Date('2026-10-30T10:00:00.500Z'))).toEqual({
      retryAfterSeconds: 30,
    })
    expect(verifyLockout(4, last, new Date('2026-10-30T10:00:29Z'))).toEqual({
      retryAfterSeconds: 1,
    })
    expect(verifyLockout(4, last, new Date('2026-10-30T10:00:30Z'))).toBeNull()
    expect(verifyLockout(5, last, new Date('2026-10-30T10:00:30Z'))).toEqual({
      retryAfterSeconds: 30,
    })
    expect(verifyLockout(9, null, last)).toBeNull()
  })
})
