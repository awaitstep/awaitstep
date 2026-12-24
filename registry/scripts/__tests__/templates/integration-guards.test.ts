import { beforeEach, describe, expect, it, vi } from 'vitest'
import postmark from '../../../nodes/postmark/1.0.0/template.js'
import mailgun from '../../../nodes/mailgun/1.0.0/template.js'
import brevo from '../../../nodes/brevo/1.0.0/template.js'
import whatsapp from '../../../nodes/whatsapp-business/1.0.0/template.js'
import neon from '../../../nodes/neon/1.0.0/template.js'
import turso from '../../../nodes/turso/1.0.0/template.js'
import posthog from '../../../nodes/posthog/1.0.0/template.js'
import gitlab from '../../../nodes/gitlab/1.0.0/template.js'
import calendly from '../../../nodes/calendly/1.0.0/template.js'
import calcom from '../../../nodes/cal-com/1.0.0/template.js'
import clickup from '../../../nodes/clickup/1.0.0/template.js'
import pipedrive from '../../../nodes/pipedrive/1.0.0/template.js'
import clerk from '../../../nodes/clerk/1.0.0/template.js'
import { mockFetch, type Template } from './stub-fetch.js'

const KEY = 'secret-key-0123456789'
const email = { from: 'a@example.com', to: 'b@example.com', subject: 'Hi' }

/** Each node with the smallest settings that send one request, and the variable its key is in. */
const nodes: [string, unknown, string, Record<string, string>, Record<string, unknown>][] = [
  [
    'Postmark',
    postmark,
    'POSTMARK_SERVER_TOKEN',
    {},
    { action: 'Send Email', ...email, textBody: 'Hello' },
  ],
  [
    'Mailgun',
    mailgun,
    'MAILGUN_API_KEY',
    {},
    { action: 'Send Email', ...email, domain: 'mg.example.com', text: 'Hello' },
  ],
  ['Brevo', brevo, 'BREVO_API_KEY', {}, { action: 'Send Email', ...email, textContent: 'Hello' }],
  [
    'WhatsApp',
    whatsapp,
    'WHATSAPP_ACCESS_TOKEN',
    { WHATSAPP_PHONE_NUMBER_ID: '106540352242922' },
    { action: 'Send Text', to: '+233201234567', body: 'Hi' },
  ],
  [
    'Turso',
    turso,
    'TURSO_AUTH_TOKEN',
    { TURSO_DATABASE_URL: 'libsql://app-acme.turso.io' },
    { action: 'Run Query', query: 'select 1' },
  ],
  [
    'PostHog',
    posthog,
    'POSTHOG_API_KEY',
    {},
    { action: 'Capture Event', distinctId: 'u1', event: 'signed_up' },
  ],
  [
    'GitLab',
    gitlab,
    'GITLAB_TOKEN',
    {},
    { action: 'Create Issue', project: 'acme/app', title: 'Bug' },
  ],
  ['Calendly', calendly, 'CALENDLY_API_TOKEN', {}, { action: 'Cancel Booking', booking: 'EV-1' }],
  ['Cal.com', calcom, 'CALCOM_API_KEY', {}, { action: 'Cancel Booking', bookingUid: 'bk_1' }],
  ['ClickUp', clickup, 'CLICKUP_API_TOKEN', {}, { action: 'Get Task', taskId: '86a1' }],
  ['Pipedrive', pipedrive, 'PIPEDRIVE_API_TOKEN', {}, { action: 'Create Person', name: 'Ada' }],
  ['Clerk', clerk, 'CLERK_SECRET_KEY', {}, { action: 'Get User', userId: 'user_1' }],
]
// Neon's key is its connection string, which has its own shape.
const NEON_URL = `postgresql://app:${KEY}@ep-cool-123.us-east-2.aws.neon.tech/main`
const all: typeof nodes = [
  ...nodes,
  ['Neon', neon, 'NEON_DATABASE_URL', {}, { action: 'Run Query', query: 'select 1' }],
]

const ask = (
  template: unknown,
  keyName: string,
  env: Record<string, string>,
  config: Record<string, unknown>,
  key?: string,
) =>
  (template as Template)({
    config,
    env: { ...env, [keyName]: key ?? (keyName === 'NEON_DATABASE_URL' ? NEON_URL : KEY) },
  })
const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no failure',
    (error: Error) => error.message,
  )

beforeEach(() => {
  vi.restoreAllMocks()
})

describe.each(all)(
  '%s: what every node that carries a key holds to',
  (service, template, keyName, env, config) => {
    it('never follows a redirect, which would carry the key somewhere else', async () => {
      const fetchMock = mockFetch({})
      await ask(template, keyName, env, config).catch(() => undefined)
      expect(fetchMock).toHaveBeenCalled()
      for (const [, init] of fetchMock.mock.calls as [string, RequestInit][])
        expect(init.redirect).toBe('manual')
    })

    it('fails the step on a redirect answer', async () => {
      mockFetch('', 302)
      expect(await failureOf(ask(template, keyName, env, config))).toBe(
        `${service} answered with a redirect, which is not followed`,
      )
    })

    it.each([
      ['empty', ''],
      ['with a line break', `${KEY.slice(0, 8)}\n${KEY.slice(8)}`],
      ['with a space', `${KEY.slice(0, 8)} ${KEY.slice(8)}`],
    ])('refuses a key that is %s, without sending or repeating it', async (_name, key) => {
      const fetchMock = mockFetch({})
      const failure = await failureOf(ask(template, keyName, env, config, key))
      expect(failure).toContain(`${keyName} is empty, or has a space or a line break in it`)
      expect(failure).not.toContain(KEY.slice(8))
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('names the service in a refusal, with the key taken out of it', async () => {
      mockFetch({ message: `no access for ${KEY} or ${encodeURIComponent(`${KEY}`)}` }, 401)
      const failure = await failureOf(ask(template, keyName, env, config))
      expect(failure).toContain(`${service} API error (401): no access for [redacted]`)
      expect(failure).not.toContain(KEY)
    })

    it('keeps a refusal that is not JSON short, with the key taken out of it', async () => {
      mockFetch(`<html>${KEY} ${'x'.repeat(5000)}</html>`, 500)
      const failure = await failureOf(ask(template, keyName, env, config))
      expect(failure.startsWith(`${service} API error (500): <html>[redacted]`)).toBe(true)
      expect(failure.length).toBeLessThan(400)
    })

    it('says only that the service could not be reached, since the reason can repeat what was sent', async () => {
      global.fetch = vi
        .fn()
        .mockRejectedValue(new TypeError(`fetch failed for ${KEY}`)) as unknown as typeof fetch
      expect(await failureOf(ask(template, keyName, env, config))).toBe(
        `${service} could not be reached (TypeError)`,
      )
    })

    it('refuses an action it does not have', async () => {
      const fetchMock = mockFetch({})
      const failure = await failureOf(
        ask(template, keyName, env, { ...config, action: 'Drop Everything' }),
      )
      expect(failure).toContain('unknown action "Drop Everything"')
      expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(0)
    })

    it('refuses a key too short to be taken out of what the step stores', async () => {
      const fetchMock = mockFetch({})
      expect(await failureOf(ask(template, keyName, env, config, 'abc1234'))).toContain(
        `${keyName} is too short to be a key`,
      )
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('refuses an answer too large to read', async () => {
      mockFetch('x'.repeat(12 * 1024 * 1024 + 1))
      expect(await failureOf(ask(template, keyName, env, config))).toBe(
        `${service} answered with more than 12 MB, which is not read`,
      )
    })
  },
)

const settingsOf = (service: string) => {
  const found = all.find(([name]) => name === service)
  if (!found) throw new Error(`no node called ${service}`)
  const [, template, keyName, env, config] = found
  return { template, keyName, env, config }
}
const many = (count: number, entry: (at: number) => unknown) =>
  Array.from({ length: count }, (_, at) => entry(at))

describe.each(['Postmark', 'Mailgun', 'Brevo'])(
  '%s: how many people one send can reach',
  (service) => {
    const { template, keyName, env, config } = settingsOf(service)

    it.each([
      [
        'more than 50 across To, Cc and Bcc',
        { to: many(30, (at) => `a${at}@example.com`), cc: many(21, (at) => `c${at}@example.com`) },
        'at most 50 addresses in To, Cc and Bcc together',
      ],
      [
        'several addresses written as one entry of a list',
        { to: many(50, (at) => ({ email: `a${at}@example.com,b${at}@example.com` })) },
        'To has an entry that is not one email address',
      ],
      [
        'two addresses with a space between them',
        { to: 'a@example.com b@example.com' },
        'not one email address',
      ],
      [
        'two addresses with a semicolon between them',
        { to: 'a@example.com;b@example.com' },
        'not one email address',
      ],
      [
        'more than 50 in one text',
        { to: many(51, (at) => `a${at}@example.com`).join(',') },
        'To has more than 50 entries',
      ],
      // Text this long is not read: cutting it up would take the step's whole time.
      [
        'text too long to be addresses',
        { bcc: '<'.repeat(100_000) },
        'Bcc is longer than 20,000 characters',
      ],
      [
        'an unclosed angle bracket, however long',
        { cc: `a@example.com, ${'<'.repeat(19_000)}` },
        'Cc is longer than',
      ],
    ])('refuses %s before anything is sent', async (_name, extra, message) => {
      const fetchMock = mockFetch({})
      expect(await failureOf(ask(template, keyName, env, { ...config, ...extra }))).toContain(
        message,
      )
      expect(fetchMock).not.toHaveBeenCalled()
    })
  },
)

// Postmark and Mailgun take a name and its address as one text, so a name must not hide a second address.
it.each(['Postmark', 'Mailgun'])(
  '%s refuses a second address written as a name',
  async (service) => {
    const { template, keyName, env, config } = settingsOf(service)
    const fetchMock = mockFetch({})
    expect(
      await failureOf(
        ask(template, keyName, env, { ...config, to: 'b@example.com <a@example.com>' }),
      ),
    ).toContain('not one email address')
    expect(fetchMock).not.toHaveBeenCalled()
  },
)

describe('limits a run cannot raise', () => {
  it.each([
    ['Mailgun', { region: 'api.evil.example' }, 'Region must be one of US, EU'],
    ['Mailgun', { tags: many(11, (at) => `t${at}`) }, 'at most 10 tags'],
    ['Brevo', { tags: many(11, (at) => `t${at}`) }, 'at most 10 tags'],
    ['PostHog', { region: 'evil.example' }, 'Region must be one of US, EU'],
    [
      'WhatsApp',
      { action: 'Send Template', templateName: 't', parameters: many(101, (at) => `v${at}`) },
      'at most 100 body values',
    ],
    [
      'GitLab',
      {
        action: 'Start Pipeline',
        ref: 'main',
        variables: Object.fromEntries(Array.from({ length: 101 }, (_, at) => [`V${at}`, 'x'])),
      },
      'at most 100 variables',
    ],
    [
      'ClickUp',
      { action: 'Create Task', listId: '1', name: 'x', assignees: many(101, (at) => at) },
      'up to 100 user ids',
    ],
    [
      'ClickUp',
      { action: 'Create Task', listId: '1', name: 'x', tags: many(51, (at) => `t${at}`) },
      'at most 50 tags',
    ],
  ])('%s refuses %j', async (service, extra, message) => {
    const { template, keyName, env, config } = settingsOf(service)
    const fetchMock = mockFetch({})
    expect(await failureOf(ask(template, keyName, env, { ...config, ...extra }))).toContain(message)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('an answer too large for one step', () => {
  const big = 'x'.repeat(950_000)
  it.each([
    ['Postmark', { big }],
    ['Mailgun', { big }],
    ['Brevo', { big }],
    ['WhatsApp', { big }],
    ['PostHog', { big }],
    ['GitLab', { big }],
    ['ClickUp', { big }],
    ['Calendly', { resource: { big } }],
    ['Pipedrive', { success: true, data: { big } }],
    ['Clerk', { public_metadata: { big } }],
    [
      'Turso',
      {
        results: [
          {
            type: 'ok',
            response: {
              result: { cols: [{ name: 'body' }], rows: [[{ type: 'text', value: big }]] },
            },
          },
        ],
      },
    ],
  ])(
    '%s fails the step with the reason, where the run would otherwise fail without one',
    async (service, answer) => {
      const { template, keyName, env, config } = settingsOf(service)
      mockFetch(answer)
      expect(await failureOf(ask(template, keyName, env, config))).toContain(
        `${service}: the answer is too large for one step`,
      )
    },
  )
})
