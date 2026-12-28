import { describe, expect, it } from 'vitest'
import { alertMessage, alertsLimitedWith, auditAlertFacts, renderAuditEvent } from '../index.js'
import type { AuditAlertEntry, AuditEventCode, AuditFacts } from '../index.js'

/** An entry as the log keeps it: how and from where in its detail. */
function entry(event: AuditEventCode, facts: AuditFacts, actorName = 'Ama'): AuditAlertEntry {
  const words = renderAuditEvent(event, facts, { via: 'Dashboard', ip: '81.2.69.x' })
  return { event, actorName, actorType: 'user', ...words, meta: JSON.stringify(facts) }
}

const message = (...entries: AuditAlertEntry[]) =>
  alertMessage('audit.access', { organization: 'Acme', ...auditAlertFacts(entries) }, new Date())

const invites = (count: number) =>
  Array.from({ length: count }, (_, n) =>
    entry('invitation.create', { name: `p${n}@acme.test`, role: 'member' }),
  )

describe('what channels are told of the audit log', () => {
  it('says the log’s own sentence and detail, without how or from where', () => {
    expect(
      message(entry('workspace.delete.blocked', { name: 'Sales', reason: 'It is in use' })),
    ).toEqual({
      title: 'Ama tried to delete the workspace Sales',
      text: 'Blocked: It is in use',
      lines: [{ label: 'Where', value: 'Acme' }],
    })
  })

  it.each([
    ['one invited', invites(1), 'Ama invited someone'],
    ['many invited', invites(30), 'Ama invited 30 people'],
    [
      'an actor with no name',
      [entry('member.leave', { name: 'Acme' }, 'ama@acme.test')],
      'Someone left Acme',
    ],
    [
      'a key named after an address',
      [entry('api_key.create', { name: 'CI for ama@acme.test' })],
      'Ama created the access key CI for [email hidden]',
    ],
    [
      'a person added by address',
      [entry('project_member.add', { name: 'Shop', person: 'kim@münchen.example' })],
      'Ama added [email hidden] to Shop',
    ],
    [
      'an invite whatever its address looks like',
      [`jane.o'neill@acme.test`, '"jane doe"@acme.test', 'jane@10.0.0.1', 'jane'].map((name) =>
        entry('invitation.create', { name }),
      ),
      'Ama invited 4 people',
    ],
    [
      'a member known by an odd address',
      [entry('member.remove', { name: '"jane doe"@[10.0.0.1]' })],
      'Ama removed someone',
    ],
    [
      'an address split by what can’t be seen',
      [entry('variable.create', { name: 'for jane\u200b@acme\u200b.test' })],
      'Ama added the variable for [email hidden]',
    ],
  ])('names nobody’s email address: %s', (_, entries, title) => {
    const said = message(...entries)
    expect(said.title).toBe(title)
    expect(JSON.stringify(auditAlertFacts(entries))).not.toMatch(/@|81\.2\.69/)
  })

  it('keeps what the provider answered in the log', () => {
    const said = message(
      entry('workflow.takedown.forgotten', {
        name: 'Orders',
        version: 3,
        provider: 'Cloudflare',
        worker: 'orders',
        reason: 'Cannot use the access token from location: 203.0.113.7',
      }),
    )
    expect(said.text).toBe('Cloudflare · Left orders on the account')
  })

  it('names the first of many alike and lists ten more', () => {
    const removed = Array.from({ length: 30 }, (_, n) => entry('member.remove', { name: `P${n}` }))
    const said = message(...removed)
    expect(said.title).toBe('Ama removed P0 and 29 more')
    expect(said.lines[1]).toEqual({
      label: 'Also',
      value: 'P1, P2, P3, P4, P5, P6, P7, P8, P9, P10 and 19 more',
    })
  })

  it('says what each did when they differ, so none looks deleted that was not', () => {
    const said = message(
      entry('connection.delete', { name: 'Main' }),
      entry('variable.create', { name: 'TOKEN', secret: true }),
    )
    expect(said.title).toBe('Ama deleted the connection Main, and 1 more change')
    expect(said.lines[1]).toEqual({ label: 'Also', value: 'Ama added the variable TOKEN (Secret)' })
  })
})

describe('a channel’s hourly limit', () => {
  it('is an audit log group’s own, and shared by the rest', () => {
    expect(alertsLimitedWith('audit.key')).toEqual(['audit.key'])
    const rest = alertsLimitedWith('run.failed')
    expect(rest).toContain('connection.token_invalid')
    expect(rest.join()).not.toContain('audit.')
  })
})
