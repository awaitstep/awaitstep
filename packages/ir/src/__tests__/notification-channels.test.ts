import { describe, expect, it } from 'vitest'
import {
  alertMessage,
  channelFieldProblems,
  channelStored,
  cleanAlertFacts,
  type ChannelFields,
  type ChannelKind,
} from '../index.js'

const problems = (kind: ChannelKind, fields: ChannelFields) =>
  channelFieldProblems(kind, fields).map((problem) => problem.field)

describe('what a channel may be set up with', () => {
  const slack = 'https://hooks.slack.com/services/T/B/x'
  it.each<[string, ChannelKind, ChannelFields, string[]]>([
    ['Slack’s own address', 'slack', { url: slack }, []],
    ['another host for Slack', 'slack', { url: 'https://hooks.slack.com.evil.test/x' }, ['url']],
    ['a port on Slack’s host', 'slack', { url: 'https://hooks.slack.com:8443/x' }, ['url']],
    ['Discord’s own address', 'discord', { url: 'https://discord.com/api/webhooks/1/a-b' }, []],
    ['a page on Discord', 'discord', { url: 'https://discord.com/channels/1' }, ['url']],
    [
      'a Telegram token with a path in it',
      'telegram',
      { botToken: '1:a/../x', chatId: '1' },
      ['botToken'],
    ],
    ['a plain http webhook', 'webhook', { url: 'http://example.com' }, ['url']],
    ['another scheme', 'webhook', { url: 'file:///etc/passwd' }, ['url']],
    ['a password in an address', 'webhook', { url: 'https://a:b@example.com' }, ['url']],
    ['two addresses in one', 'email', { addresses: ['a@b.test, c@d.test'] }, ['addresses']],
    [
      'a line break in an address',
      'email',
      { addresses: ['a@b.test\r\nBcc:c@d.test'] },
      ['addresses'],
    ],
    ['a NUL in an address', 'email', { addresses: ['a\0@b.test'] }, ['addresses']],
    ['half an emoji in an address', 'email', { addresses: ['a\ud83d@b.test'] }, ['addresses']],
  ])('%s', (_, kind, fields, expected) => {
    expect(problems(kind, fields)).toEqual(expected)
  })

  it.each([
    ['Host', 'x', 'headers.0.name'],
    ['X-AwaitStep-Signature', 'x', 'headers.0.name'],
    ['X Key', 'x', 'headers.0.name'],
    ['X-Key', 'a\r\nHost: b', 'headers.0.value'],
  ])('refuses the header %s', (name, value, field) => {
    const headers = [{ name, value }]
    expect(problems('webhook', { url: 'https://example.com', headers })).toEqual([field])
  })
})

it('writes to an address once, however its capitals are typed', () => {
  const addresses = ['Ben@acme.test', 'ben@ACME.test', 'cleo@acme.test']
  expect(channelStored('email', { addresses }, '2026-12-01').target.addresses).toEqual([
    'Ben@acme.test',
    'cleo@acme.test',
  ])
})

it('drops saved header values when the address changes, even unchecked', () => {
  const saved = channelStored(
    'webhook',
    { url: 'https://a.test/', headers: [{ name: 'X-Key', value: 'secret' }] },
    '2026-12-01',
  )
  const same = channelStored('webhook', { headers: [{ name: 'X-Key' }] }, '2026-12-02', saved)
  expect(same.secrets.headers).toEqual({ 'X-Key': 'secret' })
  for (const url of ['https://b.test/', 'https://a.test/2', 'http://a.test/']) {
    const fields = { url, headers: [{ name: 'X-Key' }] }
    expect(channelStored('webhook', fields, '2026-12-02', saved).secrets.headers).toEqual({})
    const problems = channelFieldProblems('webhook', fields, {
      httpHosts: 'any',
      saved: saved.target,
    })
    expect(problems.map((p) => p.field)).toEqual(['headers.0.value'])
  }
})

describe('an alert', () => {
  const now = new Date('2026-12-26T12:00:00Z')
  it('keeps one line of an error, and no control characters of a name', () => {
    expect(cleanAlertFacts({ workflow: 'Pay\u202Eroll', error: 'First\nSecond' })).toEqual({
      workflow: 'Payroll',
      error: 'First',
    })
  })

  it.each([
    ['2027-01-02T00:00:00Z', false, 'Access key “CI” expires on Jan 2, 2027'],
    ['2026-12-27T00:00:00Z', true, 'Access key “CI” expires in less than a day'],
    ['2026-12-26T11:59:00Z', true, 'Access key “CI” has expired'],
  ])('says when a key expires: %s', (expiresAt, lastWarning, title) => {
    const facts = { key: 'CI', expiresAt, lastWarning }
    expect(alertMessage('api_key.expiring', facts, now).title).toBe(title)
  })
})
