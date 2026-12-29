import { describe, expect, it, vi } from 'vitest'
import type { AlertStore } from '@awaitstep/db'
import { CONFIRM_REQUIRED } from '@awaitstep/ir'
import { seedAcme } from '../../__tests__/sqlite-app.js'
import { createAlerts, createChannelSenders } from '../../lib/alerts/index.js'
import { tellRunFailed } from '../../lib/run-failure.js'
import { createTokenCrypto } from '../../lib/token-crypto.js'
import { createInstanceApp } from './fixtures/instance-app.js'

// The instance's own channels on the real database: who may manage them, and
// what an organization without a choice of its own sends to them.

const SHARED = 'https://hooks.slack.com/services/T0/B0/shared-secret'
const OWN = 'https://hooks.slack.com/services/T1/B1/own-secret'

async function install({ email = false } = {}) {
  const sent: { url: string; body: string }[] = []
  const stores: AlertStore[] = []
  const alerts = createAlerts({
    webUrl: 'https://app.test',
    stores,
    senders: createChannelSenders({
      fetch: async (input, init) => {
        sent.push({ url: String(input), body: String(init?.body) })
        return new Response('ok')
      },
      ...(email && { emails: { sendRenderedEach: async () => 'sent' } as never }),
    }),
  })
  const h = createInstanceApp({}, { alerts, tokenCrypto: await createTokenCrypto('ab'.repeat(32)) })
  stores.push(h.notifications.alerts)
  await seedAcme(h)
  await h.makeOwner('u-hal')
  const call = async (method: string, path: string, body?: unknown, who = 'u-hal') => {
    const res = await h.app.request(
      `/api${path}`,
      h.as(who, { method, ...(body !== undefined && { body: JSON.stringify(body) }) }),
    )
    const text = await res.text()
    return { status: res.status, text, json: text ? JSON.parse(text) : null }
  }
  const shared = async (failures = true) => {
    const res = await call('POST', '/ext/instance/notification-channels', {
      kind: 'slack',
      name: 'Platform team',
      fields: { url: SHARED },
      failures,
    })
    expect(res.status, res.text).toBe(201)
    return res.json.id as string
  }
  const own = async () => {
    const res = await call(
      'POST',
      '/notification-channels?org=acme',
      { kind: 'slack', name: 'Ops', fields: { url: OWN } },
      'u-ama',
    )
    expect(res.status, res.text).toBe(201)
    return res.json.id as string
  }
  /** How Acme's admin sees failed runs, then what they save. */
  const failures = () =>
    call('GET', '/org-page/notification-rules/run.failed?org=acme', undefined, 'u-ama')
  const choose = async (choice: { steps?: string[][]; off?: boolean }) => {
    const { version } = (await failures()).json
    const res = await call(
      'PUT',
      '/notification-rules/run.failed?org=acme',
      { version, steps: [], off: false, ...choice },
      'u-ama',
    )
    expect(res.status, res.text).toBe(204)
  }
  let run = 0
  /** Where a failed run in Acme is told. */
  const fail = async () => {
    sent.length = 0
    // A workflow's failures are one message an hour: each of these is a new hour's.
    h.sqlite.exec('delete from instance_notification_messages; delete from notification_messages')
    const { place } = (await h.adapter.getWorkflowFailurePlace('wf-sales', 'org-acme'))!
    run += 1
    await tellRunFailed(
      h.adapter,
      {
        place,
        workflowId: 'wf-sales',
        workflowName: 'In sales',
        runId: `r-${run}`,
        errorMessage: 'Boom',
      },
      'Charge',
      undefined,
      { raise: (db, alert) => alerts.raise(db, alert), links: alerts.links },
    )
    return sent.map(({ url }) => url)
  }
  return { h, alerts, sent, call, shared, own, failures, choose, fail }
}

describe('who may manage the instance’s channels', () => {
  const paths: [string, string, unknown?][] = [
    ['GET', '/page/notification-channels'],
    ['GET', '/page/notification-channels/options'],
    ['GET', '/page/notification-channels/x'],
    ['GET', '/page/notification-channels/x/messages'],
    ['GET', '/page/notification-channels/x/removal'],
    ['GET', '/page/notification-rules'],
    ['GET', '/page/notification-rules/run.failed'],
    ['POST', '/notification-channels', { kind: 'slack', name: 'A', fields: { url: SHARED } }],
    ['POST', '/notification-channels/test', { kind: 'slack', fields: { url: SHARED } }],
    ['POST', '/notification-channels/x/test', {}],
    ['PATCH', '/notification-channels/x', { enabled: false }],
    ['POST', '/notification-channels/x/secret'],
    ['DELETE', '/notification-channels/x'],
    ['PUT', '/notification-rules/run.failed', { version: null, steps: [] }],
  ]

  it.each(paths)(
    '%s %s is refused to an organization’s owner and to an access key',
    async (method, path, body) => {
      const { h, call, sent } = await install()
      const res = await call(method, `/ext/instance${path}`, body, 'u-ama')
      expect(res.status).toBe(403)
      const key = await h.seed.key(
        'k-all',
        'u-hal',
        { level: 'organization' },
        { connections: ['read', 'write'], members: ['read'], keys: ['read', 'write'] },
      )
      const withKey = await h.app.request(`/api/ext/instance${path}`, {
        ...key,
        method,
        ...(body !== undefined && { body: JSON.stringify(body) }),
      })
      expect([401, 403]).toContain(withKey.status)
      expect(sent).toHaveLength(0)
    },
  )
})

describe('an organization’s failed runs', () => {
  it('go to the instance’s channel until the organization chooses, and again once it stops', async () => {
    const h = await install()
    expect(await h.fail()).toEqual([])
    await h.shared()
    expect(await h.fail()).toEqual([SHARED])
    // Whose failure it is: that channel hears of every organization.
    expect(h.sent[0]!.body).toContain('Acme')

    const id = await h.own()
    expect(await h.fail()).toEqual([SHARED])
    await h.choose({ steps: [[id]] })
    expect(await h.fail()).toEqual([OWN])
    await h.choose({ off: true })
    expect(await h.fail()).toEqual([])
    await h.choose({})
    expect(await h.fail()).toEqual([SHARED])

    await h.choose({ steps: [[id]] })
    const gone = await h.call('DELETE', `/notification-channels/${id}?org=acme`, undefined, 'u-ama')
    expect(gone.status, gone.text).toBe(204)
    expect(await h.fail()).toEqual([SHARED])
  })

  it('still go somewhere when the organization chooses just as one is raised', async () => {
    const h = await install()
    await h.shared()
    const id = await h.own()
    // The app's own store has looked and found no channel; the default is asked next.
    const ask = h.h.notifications.alerts.store.bind(h.h.notifications.alerts)
    vi.spyOn(h.h.notifications.alerts, 'store').mockImplementationOnce(async (alert) => {
      await h.choose({ steps: [[id]] })
      return ask(alert)
    })
    expect(await h.fail()).toEqual([OWN])
  })

  it('go nowhere, and say so, while a switched-off channel of its own remains', async () => {
    const h = await install()
    await h.shared()
    const [on, off] = [await h.own(), await h.own()]
    await h.choose({ steps: [[on, off]] })
    await h.call('PATCH', `/notification-channels/${off}?org=acme`, { enabled: false }, 'u-ama')
    const removal = async (id: string) => {
      const path = `/org-page/notification-channels/${id}/removal?org=acme`
      return (await h.call('GET', path, undefined, 'u-ama')).json.alerts
    }
    expect(await removal(on)).toEqual([{ kind: 'run.failed', stillGoesTo: [] }])
    await h.choose({ steps: [[on]] })
    expect(await removal(on)).toEqual([{ kind: 'run.failed', stillGoesTo: [], toDefault: true }])
  })

  it('are shown to its admins as the default, without saying which channel that is', async () => {
    const h = await install()
    const id = await h.shared()
    await h.own()
    const answers = await Promise.all(
      [
        '/org-page/notification-rules?org=acme',
        '/org-page/notification-rules/run.failed?org=acme',
        '/org-page/notification-channels?org=acme',
        '/org-page/notification-channels/options?org=acme',
      ].map((path) => h.call('GET', path, undefined, 'u-ama')),
    )
    expect(answers[0]!.json.data).toContainEqual({
      kind: 'run.failed',
      steps: [],
      goesTo: 'default',
      hasDefault: true,
      version: null,
    })
    expect(answers[1]!.json).toMatchObject({ goesTo: 'default', hasDefault: true })
    for (const { status, text } of answers) {
      expect(status).toBe(200)
      expect(text).not.toMatch(new RegExp(`Platform team|hooks\\.slack\\.com/services/T0|${id}`))
    }
    const read = await h.call(
      'GET',
      `/org-page/notification-channels/${id}?org=acme`,
      undefined,
      'u-ama',
    )
    expect(read.status).toBe(404)
  })

  it('can’t be sent to an instance channel picked by its id', async () => {
    const h = await install()
    const id = await h.shared()
    const { version } = (await h.failures()).json
    const res = await h.call(
      'PUT',
      '/notification-rules/run.failed?org=acme',
      { version, steps: [[id]], off: false },
      'u-ama',
    )
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await h.fail()).toEqual([SHARED])
  })
})

it('tells the instance’s channels alone of an instance change, naming no channel', async () => {
  const h = await install()
  const id = await h.shared(false)
  await h.own()
  const chosen = await h.call('PUT', '/ext/instance/notification-rules/instance.changed', {
    version: null,
    steps: [[id]],
    off: false,
  })
  expect(chosen.status, chosen.text).toBe(204)
  h.sent.length = 0
  const res = await h.call('PATCH', '/ext/instance/settings', { signups: 'invited' })
  expect(res.status, res.text).toBe(200)
  await h.alerts.sendDue(h.h.adapter)
  expect(new Set(h.sent.map(({ url }) => url))).toEqual(new Set([SHARED]))
  const said = h.sent.map(({ body }) => body).join()
  expect(said).toContain('Hal Ito')
  expect(said).not.toMatch(/Platform team|@example\.test/)

  const refused = await h.call(
    'GET',
    '/org-page/notification-rules/instance.changed?org=acme',
    undefined,
    'u-ama',
  )
  expect(refused.status).toBeGreaterThanOrEqual(400)
  // What every organization's log says of it.
  const log = await h.h.db.select().from(h.h.schema.auditEvents)
  expect(JSON.stringify(log)).not.toContain('Platform team')
})

describe('the hint to add a channel', () => {
  const deploy = (h: Awaited<ReturnType<typeof install>>) =>
    h.h.sqlite
      .prepare(
        `insert into deployments (id, workflow_id, service_name, status, created_at)
         values ('d-1', 'wf-sales', 'in-sales', 'success', '2026-10-20T00:00:00.000Z')`,
      )
      .run()
  const show = async (h: Awaited<ReturnType<typeof install>>, who?: string) =>
    (await h.call('GET', '/ext/instance/channel-notice', undefined, who)).json

  it('shows to an instance owner once something is deployed, until failures reach a channel', async () => {
    const h = await install()
    expect(await show(h)).toEqual({ show: false })
    deploy(h)
    expect(await show(h)).toEqual({ show: true })
    expect(await show(h, 'u-ama')).toEqual({ show: false })
    const id = await h.shared()
    expect(await show(h)).toEqual({ show: false })
    await h.call('PATCH', `/ext/instance/notification-channels/${id}`, { enabled: false })
    expect(await show(h)).toEqual({ show: true })
  })

  it('never shows where people are emailed about failures', async () => {
    const h = await install({ email: true })
    deploy(h)
    expect(await show(h)).toEqual({ show: false })
  })
})

it('asks an owner with a second step to confirm before a change', async () => {
  const h = await install()
  await h.h.seed.person('u-ivy', 'Ivy Moe', 'ivy@example.test', { twoFactorEnabled: true })
  await h.h.makeOwner('u-ivy')
  await h.h.db.insert(h.h.schema.session).values({
    id: 'session-u-ivy',
    userId: 'u-ivy',
    token: 'made-up',
    expiresAt: '2030-01-01T00:00:00.000Z',
    createdAt: '2026-10-20T00:00:00.000Z',
    updatedAt: '2026-10-20T00:00:00.000Z',
  })
  const res = await h.call(
    'POST',
    '/ext/instance/notification-channels',
    { kind: 'slack', name: 'A', fields: { url: SHARED } },
    'u-ivy',
  )
  expect(res.status).toBe(403)
  expect(res.json.code).toBe(CONFIRM_REQUIRED)
})
