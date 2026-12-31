import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { alertFailureGroup } from '@awaitstep/ir'
import { createAlerts, createChannelSenders, raiseExpiring } from '../lib/alerts/index.js'
import { slackText } from '../lib/alerts/slack.js'
import { recordSignIn } from '../lib/audit.js'
import { auditAlerting } from '../lib/audit-alerts.js'
import { createTokenCrypto } from '../lib/token-crypto.js'
import { tellRunFailed } from '../lib/run-failure.js'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

const ORG = 'org=acme'
const SLACK = 'https://hooks.slack.com/services/T1/B1/slack-secret'
const HOOK = 'https://ops.example.com/in?token=url-secret'

interface Sent {
  url: string
  headers: Headers
  body: string
}
type Answer = (url: string) => Response | Promise<Response>

/** Acme with channels that reach a fake internet: `answer` says how it responds. */
async function acme(options: { http?: string[]; crypto?: boolean; membersOnly?: boolean } = {}) {
  const sent: Sent[] = []
  const net = { answer: (() => new Response('ok')) as Answer }
  const alerts = createAlerts({
    webUrl: 'https://app.test',
    senders: createChannelSenders({
      fetch: async (input, init) => {
        const url = String(input)
        sent.push({ url, headers: new Headers(init?.headers), body: String(init?.body) })
        return net.answer(url)
      },
      emails: {
        sendRenderedEach: async (to: readonly string[]) => {
          sent.push({ url: `mailto:${to.join()}`, headers: new Headers(), body: '' })
          return 'sent'
        },
      } as never,
    }),
    allowsHttp: (host) => (options.http ?? []).includes(host),
    membersOnly: options.membersOnly,
  })
  const h = createSqliteApp({
    alerts,
    ...(options.crypto !== false && { tokenCrypto: await createTokenCrypto('ab'.repeat(32)) }),
  })
  await seedAcme(h)
  const call = async (method: string, path: string, body?: unknown, who = 'u-ama') => {
    const res = await h.app.request(
      `/api${path}?${ORG}`,
      h.as(who, { method, ...(body !== undefined && { body: JSON.stringify(body) }) }),
    )
    const text = await res.text()
    return { status: res.status, text, json: text ? JSON.parse(text) : null }
  }
  const add = async (kind: string, name: string, fields: object, failures = false) => {
    const res = await call('POST', '/notification-channels', { kind, name, fields, failures })
    expect(res.status, res.text).toBe(201)
    return res.json as { id: string; signingSecret?: string }
  }
  return { h, alerts, sent, net, call, add }
}

type Acme = Awaited<ReturnType<typeof acme>>

async function failRun({ h, alerts }: Acme, runId: string, errorMessage = 'Boom', step = 'Charge') {
  const place = await h.adapter.getWorkflowFailurePlace('wf-sales', 'org-acme')
  await tellRunFailed(
    h.adapter,
    { place: place!.place, workflowId: 'wf-sales', workflowName: 'In sales', runId, errorMessage },
    step,
    undefined,
    { raise: (db, alert) => alerts.raise(db, alert), links: alerts.links },
  )
}

/** Every delivery that waits is due now. */
const letTimePass = (h: SqliteApp) =>
  h.sqlite
    .prepare(
      `update notification_deliveries set next_at = '2026-01-01T00:00:00.000Z' where status = 'waiting'`,
    )
    .run()

describe('who may use notification channels', () => {
  const paths: [string, string, unknown?][] = [
    ['GET', '/org-page/notification-channels'],
    ['GET', '/org-page/notification-channels/options'],
    ['GET', '/org-page/notification-channels/x'],
    ['GET', '/org-page/notification-channels/x/messages'],
    ['GET', '/org-page/notification-channels/x/removal'],
    ['GET', '/org-page/notification-rules'],
    ['GET', '/org-page/notification-rules/run.failed'],
    ['POST', '/notification-channels', { kind: 'slack', name: 'A', fields: { url: SLACK } }],
    ['POST', '/notification-channels/test', { kind: 'slack', fields: { url: SLACK } }],
    ['POST', '/notification-channels/x/test', {}],
    ['PATCH', '/notification-channels/x', { enabled: false }],
    ['POST', '/notification-channels/x/secret'],
    ['DELETE', '/notification-channels/x'],
    ['PUT', '/notification-rules/run.failed', { version: null, steps: [] }],
  ]

  it.each(paths)(
    '%s %s is refused to a member and to an access key',
    async (method, path, body) => {
      const { h, call, sent } = await acme()
      expect((await call(method, path, body, 'u-dan')).status).toBe(403)
      const key = await h.seed.key(
        'k-all',
        'u-ama',
        { level: 'organization' },
        { connections: ['read', 'write'], members: ['read'], keys: ['read', 'write'] },
      )
      const res = await h.app.request(`/api${path}`, {
        ...key,
        method,
        ...(body !== undefined && { body: JSON.stringify(body) }),
      })
      expect([401, 403]).toContain(res.status)
      expect(sent).toHaveLength(0)
    },
  )

  it('keeps one organization’s channels from another’s admins', async () => {
    const { h, call, add } = await acme()
    const { id } = await add('slack', 'Ops', { url: SLACK })
    const other = (method: string, path: string, body?: unknown) =>
      h.app.request(
        `/api${path}?org=globex`,
        h.as('u-cleo', { method, ...(body !== undefined && { body: JSON.stringify(body) }) }),
      )
    expect((await other('GET', `/org-page/notification-channels/${id}`)).status).toBe(404)
    expect(
      await (await other('GET', `/org-page/notification-channels/${id}/messages`)).json(),
    ).toEqual({ data: [] })
    expect((await other('PATCH', `/notification-channels/${id}`, { enabled: false })).status).toBe(
      404,
    )
    expect((await other('POST', `/notification-channels/${id}/test`, {})).status).toBe(404)
    expect((await other('DELETE', `/notification-channels/${id}`)).status).toBe(404)
    expect(
      (await other('PUT', '/notification-rules/run.failed', { version: null, steps: [[id]] }))
        .status,
    ).toBe(409)
    expect((await call('GET', `/org-page/notification-channels/${id}`)).json.enabled).toBe(true)
  })
})

describe('what a channel keeps secret', () => {
  it('is never answered again, nor put in the audit log', async () => {
    const { h, call, add } = await acme()
    const { id, signingSecret } = await add(
      'webhook',
      'On-call',
      { url: HOOK, headers: [{ name: 'Authorization', value: 'Bearer header-secret' }] },
      true,
    )
    await add('telegram', 'Phone', { botToken: `12345:${'b'.repeat(35)}`, chatId: '-100200' })
    expect(signingSecret).toMatch(/^whsec_.{43}$/)
    await call('POST', `/notification-channels/${id}/test`, {})
    await call('PATCH', `/notification-channels/${id}`, { name: 'On-call 2', revision: 1 })
    const answers = await Promise.all(
      [
        '/org-page/notification-channels',
        `/org-page/notification-channels/${id}`,
        `/org-page/notification-channels/${id}/messages`,
        '/org-page/notification-rules',
        '/org-page/notification-rules/run.failed',
      ].map((path) => call('GET', path)),
    )
    const kept =
      answers.map((a) => a.text).join() +
      JSON.stringify(h.sqlite.prepare('select * from audit_events').all())
    expect(answers[1]!.json.target).toMatchObject({
      host: 'ops.example.com',
      headers: [{ name: 'Authorization' }],
    })
    for (const secret of ['url-secret', 'header-secret', 'bbbbb', signingSecret!]) {
      expect(kept).not.toContain(secret)
    }
    const rows = JSON.stringify(h.sqlite.prepare('select * from notification_channels').all())
    for (const secret of ['url-secret', 'header-secret', 'bbbbb', signingSecret!]) {
      expect(rows).not.toContain(secret)
    }
  })

  it('does not follow a new address, not even on the same host', async () => {
    const { sent, call, add } = await acme()
    const headers = [{ name: 'X-Key', value: 'header-secret' }]
    const { id } = await add('webhook', 'On-call', { url: HOOK, headers })
    for (const url of ['https://evil.example.net/', 'https://ops.example.com/someone-else']) {
      for (const [method, path] of [
        ['PATCH', `/notification-channels/${id}`],
        ['POST', `/notification-channels/${id}/test`],
      ] as const) {
        const res = await call(method, path, {
          revision: 1,
          fields: { url, headers: [{ name: 'X-Key' }] },
        })
        expect(res.status).toBe(422)
        expect(res.json.details).toEqual([
          { path: 'fields.headers.0.value', message: 'Enter a value.' },
        ])
        expect((await call(method, path, { revision: 1, fields: { url } })).status).toBe(422)
      }
    }
    expect(sent).toHaveLength(0)
    // At the address that is saved, a value left out is the one saved.
    const kept = {
      revision: 1,
      fields: { headers: [{ name: 'X-Key' }, { name: 'X-B', value: '1' }] },
    }
    expect((await call('PATCH', `/notification-channels/${id}`, kept)).status).toBe(204)
    await call('POST', `/notification-channels/${id}/test`, {})
    expect(sent[0]!.url).toBe(HOOK)
    expect(sent[0]!.headers.get('x-key')).toBe('header-secret')
  })

  it('is not saved by a server that can’t encrypt it', async () => {
    const { h, call } = await acme({ crypto: false })
    const res = await call('POST', '/notification-channels', {
      kind: 'slack',
      name: 'Ops',
      fields: { url: SLACK },
    })
    expect(res.status).toBe(409)
    expect(h.sqlite.prepare('select * from notification_channels').all()).toEqual([])
  })
})

describe('an instance whose email channels reach members alone', () => {
  const FIELDS = { addresses: ['Ben@acme.test', 'cleo@globex.test'] }

  it('takes no address that isn’t a member’s confirmed one, on adding, changing or testing', async () => {
    const { h, call, add, sent } = await acme({ membersOnly: true })
    await h.seed.person('u-new', 'New', 'new@acme.test', { emailVerified: false })
    await h.seed.member('u-new', 'org-acme', 'member')
    const { id } = await add('email', 'Ops', { addresses: ['Ben@acme.test'] })
    const { revision } = (await call('GET', `/org-page/notification-channels/${id}`)).json
    const unconfirmed = { addresses: ['new@acme.test'] }
    for (const fields of [FIELDS, unconfirmed]) {
      const refusals = [
        await call('POST', '/notification-channels', { kind: 'email', name: 'All', fields }),
        await call('PATCH', `/notification-channels/${id}`, { revision, fields }),
        await call('POST', '/notification-channels/test', { kind: 'email', fields }),
        await call('POST', `/notification-channels/${id}/test`, { fields }),
      ]
      expect(refusals.map((res) => res.status)).toEqual([422, 422, 422, 422])
      expect(refusals[0]!.json.details).toEqual([
        {
          path: 'fields.addresses',
          message: `${fields.addresses.at(-1)} isn’t a member’s confirmed address.`,
        },
      ])
    }
    expect(sent).toEqual([])
  })

  it('stops writing to someone who left, and says so once nobody is left', async () => {
    const acmeOrg = await acme({ membersOnly: true })
    const { h, add, call, sent } = acmeOrg
    const { id } = await add(
      'email',
      'Ops',
      { addresses: ['Ben@acme.test', 'dan@acme.test'] },
      true,
    )
    h.sqlite.prepare(`delete from member where userId = 'u-dan'`).run()
    await failRun(acmeOrg, 'run-1')
    expect(sent.map(({ url }) => url)).toEqual(['mailto:Ben@acme.test'])
    h.sqlite.prepare(`delete from member where userId = 'u-ben'`).run()
    h.sqlite.prepare('delete from notification_messages').run()
    await failRun(acmeOrg, 'run-2')
    expect(sent).toHaveLength(1)
    const { data } = (await call('GET', `/org-page/notification-channels/${id}/messages`)).json
    expect(data).toMatchObject([
      {
        status: 'failed',
        error: 'None of its addresses belong to a member of this organization.',
      },
    ])
  })

  it('writes to nobody when a store of its own doesn’t say who is a member', async () => {
    const acmeOrg = await acme({ membersOnly: true })
    const { h, add, sent } = acmeOrg
    await add('email', 'Ops', { addresses: ['Ben@acme.test'] }, true)
    const claim = h.adapter.alerts.claim.bind(h.adapter.alerts)
    const silent = vi.spyOn(h.adapter.alerts, 'claim').mockImplementation(async (asked) => {
      const claimed = await claim(asked)
      return claimed.map(({ reachable: _, ...delivery }) => delivery)
    })
    await failRun(acmeOrg, 'run-1')
    expect(silent).toHaveBeenCalled()
    expect(sent).toEqual([])
  })
})

describe('two people editing at once', () => {
  it('is said to the second, who changes nothing', async () => {
    const { h, call, add } = await acme()
    const { id } = await add('email', 'Ops', { addresses: ['a@acme.test'] })
    const path = `/notification-channels/${id}`
    const { revision } = (await call('GET', `/org-page${path}`)).json
    const save = (...addresses: string[]) =>
      call('PATCH', path, { revision, fields: { addresses } })
    expect((await save('a@acme.test', 'b@acme.test')).status).toBe(204)
    expect((await save('a@acme.test', 'c@acme.test')).status).toBe(409)
    expect((await call('PATCH', path, { fields: { addresses: ['x@acme.test'] } })).status).toBe(422)
    const { target } = (await call('GET', `/org-page${path}`)).json
    expect(target.addresses).toEqual(['a@acme.test', 'b@acme.test'])

    const rule = '/notification-rules/run.failed'
    const { version } = (await call('GET', `/org-page${rule}`)).json
    expect((await call('PUT', rule, { version, steps: [[id]] })).status).toBe(204)
    expect((await call('PUT', rule, { version, steps: [] })).status).toBe(409)
    expect((await call('GET', `/org-page${rule}`)).json.steps).toMatchObject([[{ id }]])
    const events = h.sqlite.prepare('select event from audit_events').all() as { event: string }[]
    expect(events.filter(({ event }) => event === 'alert.update')).toHaveLength(1)
  })
})

describe('a channel whose saved details can’t be read', () => {
  it('is set up anew, with a signing secret of its own', async () => {
    const { h, sent, call, add } = await acme()
    const { id } = await add('webhook', 'On-call', { url: HOOK })
    h.sqlite.prepare(`update notification_channels set config = 'other-key'`).run()
    const path = `/notification-channels/${id}`
    expect((await call('GET', `/org-page${path}`)).json).toMatchObject({ unreadable: true })
    expect((await call('PATCH', path, { revision: 1, fields: {} })).status).toBe(422)
    const saved = await call('PATCH', path, { revision: 1, fields: { url: HOOK } })
    expect(saved.json.signingSecret).toMatch(/^whsec_.{43}$/)
    await call('POST', `${path}/test`, {})
    expect(sent[0]!.headers.get('x-awaitstep-signature')).toMatch(/^[0-9a-f]{64}$/)
    expect((await call('GET', `/org-page${path}`)).json).toMatchObject({ unreadable: false })
  })
})

describe('a webhook', () => {
  it('is signed, so its receiver can check it, with a new secret from when it is made', async () => {
    const { sent, call, add } = await acme()
    const { id, signingSecret } = await add('webhook', 'On-call', { url: HOOK })
    const right = (secret: string) => {
      const { headers, body } = sent.at(-1)!
      const time = headers.get('x-awaitstep-timestamp')
      const signed = `v1:${time}:${id}:notification:${body}`
      return (
        headers.get('x-awaitstep-signature') ===
        createHmac('sha256', secret).update(signed).digest('hex')
      )
    }
    await call('POST', `/notification-channels/${id}/test`, {})
    expect(right(signingSecret!)).toBe(true)
    const made = await call('POST', `/notification-channels/${id}/secret`)
    await call('POST', `/notification-channels/${id}/test`, {})
    expect(right(signingSecret!)).toBe(false)
    expect(right(made.json.signingSecret)).toBe(true)
  })

  it('uses plain http only on a host the server allows', async () => {
    const { call } = await acme({ http: ['ntfy.lan:8080'] })
    const save = (url: string) =>
      call('POST', '/notification-channels', { kind: 'webhook', name: 'A', fields: { url } })
    expect((await save('http://ntfy.lan:8080/ops')).status).toBe(201)
    expect((await save('http://ntfy.lan/ops')).status).toBe(422)
    expect((await save('http://10.0.0.1/')).status).toBe(422)
  })
})

describe('a test message', () => {
  it('says how it went in our own words, and saves nothing typed', async () => {
    const { sent, net, call, add } = await acme()
    const { id } = await add('slack', 'Ops', { url: SLACK })
    net.answer = () => new Response('no_service slack-secret', { status: 404 })
    const failed = await call('POST', `/notification-channels/${id}/test`, {})
    expect(failed.json).toEqual({
      error: 'Slack doesn’t know this address. Copy it from Slack again.',
    })
    const row = async () => (await call('GET', '/org-page/notification-channels')).json.data[0]
    expect((await row()).last).toMatchObject({ status: 'failed' })

    net.answer = () => new Response('ok')
    const url = 'https://hooks.slack.com/services/T1/B1/other'
    const typed = await call('POST', `/notification-channels/${id}/test`, { fields: { url } })
    expect(typed.json).toEqual({ error: null })
    expect(sent.at(-1)!.url).toBe(url)
    expect((await row()).last).toMatchObject({ status: 'failed' })
    await call('POST', `/notification-channels/${id}/test`, {})
    expect(sent.at(-1)!.url).toBe(SLACK)
    expect((await row()).last).toMatchObject({ status: 'delivered', error: null })
  })

  it('is limited for the organization, whoever sends it', async () => {
    const { sent, call } = await acme()
    const body = { kind: 'slack', fields: { url: SLACK } }
    for (let n = 0; n < 10; n++) {
      await call('POST', '/notification-channels/test', body, n % 2 ? 'u-ama' : 'u-ben')
    }
    expect((await call('POST', '/notification-channels/test', body, 'u-ben')).status).toBe(429)
    expect(sent).toHaveLength(10)
  })
})

describe('a failed run', () => {
  it('goes to the first channel, told once an hour, with its error redacted', async () => {
    const a = await acme()
    await a.add('slack', 'Ops', { url: SLACK }, true)
    await failRun(a, 'run-1', 'Bad key made-up-key-of-this-test-1234567890')
    await failRun(a, 'run-2')
    expect(a.sent).toHaveLength(1)
    const text = a.sent[0]!.body
    expect(text).toContain('In sales failed at step “Charge”')
    expect(text).toContain('https://app.test/acme/project-101/sales/workflows/wf-sales/runs/run-1')
    expect(text).not.toContain('made-up-key')
  })

  it('goes to a backup only once the channel before it has failed', async () => {
    const a = await acme()
    const first = await a.add('slack', 'Ops', { url: SLACK })
    const backup = await a.add('webhook', 'On-call', { url: HOOK })
    await a.call('PUT', '/notification-rules/run.failed', {
      version: null,
      steps: [[first.id], [backup.id]],
    })
    a.net.answer = (url) => new Response('', { status: url === SLACK ? 500 : 200 })
    await failRun(a, 'run-1')
    expect(a.sent.map((s) => s.url)).toEqual([SLACK])

    letTimePass(a.h)
    await a.alerts.sendDue(a.h.adapter)
    expect(a.sent.map((s) => s.url)).toEqual([SLACK, SLACK, HOOK])
    expect(JSON.parse(a.sent[2]!.body)).toMatchObject({
      version: 1,
      event: 'run.failed',
      organization: 'Acme',
      workflow: 'In sales',
      runId: 'run-1',
      error: 'Boom',
    })
    // The same message at every try, so a receiver can tell a repeat.
    const messages = await a.call('GET', `/org-page/notification-channels/${first.id}/messages`)
    expect(messages.json.data).toMatchObject([
      { status: 'failed', error: 'Slack answered with an error (500).' },
    ])
    await a.alerts.sendDue(a.h.adapter)
    expect(a.sent).toHaveLength(3)
  })

  it('is not held up by channels that don’t answer, and sends only a few at once', async () => {
    const a = await acme()
    const hangs = await Promise.all(
      ['one', 'two', 'three'].map((name) =>
        a.add('webhook', name, { url: `https://${name}.test/` }),
      ),
    )
    const slack = await Promise.all(['A', 'B', 'C'].map((n) => a.add('slack', n, { url: SLACK })))
    const steps = [[...hangs, ...slack].map(({ id }) => id)]
    await a.call('PUT', '/notification-rules/run.failed', { version: null, steps })
    const release: (() => void)[] = []
    let open = 0
    let most = 0
    a.net.answer = async (url) => {
      most = Math.max(most, ++open)
      if (url !== SLACK) await new Promise<void>((resolve) => release.push(resolve))
      open--
      return new Response('ok')
    }
    const failed = failRun(a, 'run-1')
    const toSlack = () => a.sent.filter(({ url }) => url === SLACK)
    // The last one to hang may start only after a Slack message made room for it.
    await vi.waitFor(() => {
      expect(toSlack()).toHaveLength(3)
      expect(release).toHaveLength(3)
    })
    release.forEach((go) => go())
    await failed
    expect(most).toBeLessThanOrEqual(4)
  })

  it('still reaches the Inbox when its channels can’t be stored', async () => {
    const a = await acme()
    await a.add('slack', 'Ops', { url: SLACK }, true)
    await a.h.seed.workspaceGrant('ws-sales', 'u-dan', 'admin')
    a.h.sqlite.exec('drop table notification_messages')
    await failRun(a, 'run-1')
    expect(a.h.sqlite.prepare('select * from notifications').all()).not.toHaveLength(0)
  })

  it('is one alert per workflow, kind and hour', () => {
    const at = new Date('2026-12-26T17:59:59Z')
    expect(alertFailureGroup('run.failed', 'wf', at)).not.toBe(
      alertFailureGroup('run.failed', 'wf', new Date('2026-12-26T18:00:00Z')),
    )
  })
})

it('warns of an expiring key once', async () => {
  const a = await acme()
  const { id } = await a.add('slack', 'Ops', { url: SLACK })
  await a.call('PUT', '/notification-rules/api_key.expiring', { version: null, steps: [[id]] })
  await a.h.seed.key('k-1', 'u-ama', { level: 'organization' }, {})
  a.h.sqlite
    .prepare('update api_keys set expires_at = ?')
    .run(new Date(Date.now() + 3 * 86_400_000).toISOString())
  await raiseExpiring(a.h.adapter, a.alerts, 'api_key.expiring')
  await raiseExpiring(a.h.adapter, a.alerts, 'api_key.expiring')
  expect(a.sent).toHaveLength(1)
  expect(a.sent[0]!.body).toContain('https://app.test/acme/api-keys')
})

describe('the audit log', () => {
  const choose = ({ call }: Acme, kind: string, steps: string[][]) =>
    call('PUT', `/notification-rules/${kind}`, { version: null, steps })
  const texts = (sent: Sent[]) => sent.map((message) => message.body)

  it('tells a group’s channels of what happened, and no other’s', async () => {
    const h = await acme()
    const keys = await h.add('webhook', 'Keys', { url: HOOK })
    const locks = await h.add('slack', 'Locks', { url: SLACK })
    expect((await choose(h, 'audit.lock', [[locks.id]])).status).toBe(204)
    expect(h.sent).toHaveLength(0)
    expect((await choose(h, 'audit.key', [[keys.id]])).status).toBe(204)
    // Its own change is the group's first.
    await vi.waitFor(() => expect(h.sent).toHaveLength(1))
    const made = await h.call('POST', '/env-vars', {
      name: 'STRIPE_KEY',
      value: 'secret-value-of-this-test',
      isSecret: true,
    })
    expect(made.status, made.text).toBe(201)
    await vi.waitFor(() => expect(h.sent).toHaveLength(2))
    const [, said] = h.sent
    expect(said!.url).toBe(HOOK)
    expect(JSON.parse(said!.body)).toMatchObject({
      event: 'audit.key',
      title: expect.stringMatching(/ added the variable STRIPE_KEY$/),
      url: 'https://app.test/acme/audit',
      changeCount: 1,
      actorType: 'user',
      changes: [{ event: 'variable.create', action: 'added the variable', target: 'STRIPE_KEY' }],
    })
    expect(texts(h.sent).join()).not.toMatch(/secret-value|@acme|Dashboard/)
  })

  it('sends one message for one action, however many it covers', async () => {
    const h = await acme()
    const { id } = await h.add('slack', 'People', { url: SLACK })
    await choose(h, 'audit.access', [[id]])
    const emails = Array.from({ length: 5 }, (_, n) => `new${n}@acme.test`)
    const res = await h.call('POST', '/invitations', { emails, role: 'member' })
    expect(res.status, res.text).toBe(201)
    await vi.waitFor(() => expect(h.sent).toHaveLength(1))
    expect(h.sent[0]!.body).toMatch(/invited 5 people/)
    expect(h.sent[0]!.body).not.toMatch(/@acme/)
  })

  it('sends nothing while the audit log is off', async () => {
    const h = await acme()
    const { id } = await h.add('slack', 'Keys', { url: SLACK })
    await choose(h, 'audit.key', [[id]])
    await vi.waitFor(() => expect(h.sent).toHaveLength(1))
    const raise = vi.spyOn(h.h.adapter, 'insertPersonAuditEvents')
    await recordSignIn(
      h.h.adapter,
      { auditOn: async () => false },
      { id: 's', userId: 'u-ama' },
      auditAlerting(h.alerts),
    )
    expect(raise).not.toHaveBeenCalled()
  })

  it('tells of a sign-in, and never fails or holds one up', async () => {
    const h = await acme()
    const { id } = await h.add('slack', 'Sign-ins', { url: SLACK })
    await choose(h, 'audit.auth', [[id]])
    const signIn = (session: string) =>
      recordSignIn(
        h.h.adapter,
        { auditOn: async () => true },
        { id: session, userId: 'u-ama', ipAddress: '81.2.69.160' },
        auditAlerting(h.alerts),
      )
    let answer: (() => void) | undefined
    h.net.answer = () =>
      new Promise((resolve) => (answer = () => resolve(new Response('no', { status: 500 }))))
    await signIn('s1')
    await vi.waitFor(() => expect(h.sent).toHaveLength(1))
    expect(h.sent[0]!.body).toMatch(/signed in to Acme/)
    expect(h.sent[0]!.body).not.toMatch(/81\.2/)
    answer!()
    vi.spyOn(h.h.adapter.alerts, 'store').mockRejectedValue(new Error('disk full'))
    await expect(signIn('s2')).resolves.toBeUndefined()
  })
})

describe('Slack', () => {
  it('takes a message of the longest names, however they are escaped', () => {
    const name = '&'.repeat(200)
    const text = slackText({
      title: name + name,
      text: name,
      lines: Array.from({ length: 11 }, () => ({ label: 'Also', value: name })),
      link: { label: 'Open audit log', url: 'https://app.test/acme/audit' },
    })
    expect(text.length).toBeLessThanOrEqual(3_000)
    expect(text).toMatch(/^\*(?:&amp;)+…\*\n(?:&amp;)+\n/)
    expect(text).toMatch(/&amp;…\n<https:\/\/app\.test\/acme\/audit\|Open audit log>$/)
  })
})
