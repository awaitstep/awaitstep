import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reportCredentials, signedHeaders, type RunDelivery, type SignedKind } from '@awaitstep/sdk'
import {
  REPORTS_UNENCRYPTED,
  REPORTS_UNREACHABLE,
  reportWarnings,
  runReportsAt,
} from '../lib/run-report-address.js'
import { reportClaimsOf, reportSigningSecret, signReportToken } from '../lib/run-report-token.js'
import { takeOwnDeliveries, type OwnRunDelivery } from '../lib/run-reports.js'
import {
  createTestApp,
  mockDb,
  resetStore,
  sentNotifications,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
  seedReportKey,
} from './helpers.js'
import { deliveredStep, runDelivery } from './fixtures/run-delivery.js'

const SECRET = 'a-test-secret'
const REPORTS = { url: 'https://api.example.com/api/run-reports', secret: SECRET }

let connections = 0
const claims = () => ({
  organizationId: TEST_ORG_ID,
  workflowId: 'wf-1',
  // Its own: deliveries are counted per key, for the whole file.
  connectionId: `conn-${++connections}`,
  versionId: 'v-1',
  versionNumber: 1,
  key: `key-${connections}`,
})

describe('a report token', () => {
  it('carries what it was signed for, and its second part is what its requests are signed with', async () => {
    const mine = claims()
    const [payload, signature] = (await signReportToken(SECRET, mine)).split('.')
    expect(reportClaimsOf(payload!)).toEqual(mine)
    expect(await reportSigningSecret(SECRET, payload!)).toBe(signature)
    expect(await reportSigningSecret('another', payload!)).not.toBe(signature)
  })

  it.each([
    ['nothing', ''],
    ['no base64', '!!'],
    ['no JSON', Buffer.from('{').toString('base64url')],
    ['null', Buffer.from('null').toString('base64url')],
    ['claims missing a part', Buffer.from(JSON.stringify({ workflowId: 'wf-1' })).toString('base64url')], // prettier-ignore
  ])('has no claims in %s', (_what, payload) => {
    expect(reportClaimsOf(payload)).toBeNull()
  })
})

describe('where run trackers deliver', () => {
  it.each([
    ['https://flows.example.com', { url: 'https://flows.example.com/api/run-reports' }],
    ['https://example.com/awaitstep/', { url: 'https://example.com/awaitstep/api/run-reports' }],
    ['https://203.0.113.9', { url: 'https://203.0.113.9/api/run-reports' }],
    ['http://flows.example.com', { url: 'http://flows.example.com/api/run-reports', unencrypted: true }], // prettier-ignore
    ['https://localhost:3000', { url: 'https://localhost:3000/api/run-reports', unreachable: true }], // prettier-ignore
    ['http://localhost:8080', { url: 'http://localhost:8080/api/run-reports', unreachable: true }],
    ['https://10.1.2.3', { url: 'https://10.1.2.3/api/run-reports', unreachable: true }],
    ['https://[fd00::1]', { url: 'https://[fd00::1]/api/run-reports', unreachable: true }],
    ['https://awaitstep.internal', { url: 'https://awaitstep.internal/api/run-reports', unreachable: true }], // prettier-ignore
  ])(
    'is the public address %s, marked when a deployed Worker can not use it safely',
    (publicUrl, at) => {
      expect(runReportsAt({ override: undefined, publicUrl }, SECRET)).toEqual({ ...at, secret: SECRET }) // prettier-ignore
    },
  )

  it.each([undefined, 'not a url', 'ftp://x.example.com', 'https://u:p@x.example.com'])(
    'is nowhere for the public address %s',
    (publicUrl) => {
      expect(runReportsAt({ override: undefined, publicUrl }, SECRET)).toBeUndefined()
    },
  )

  it('is the override’s over the public address, marked the same way', () => {
    const at = (override: string) =>
      runReportsAt({ override, publicUrl: 'https://flows.example.com' }, SECRET)
    expect(at('https://tunnel.example.com')).toEqual({ url: 'https://tunnel.example.com/api/run-reports', secret: SECRET }) // prettier-ignore
    expect(at('http://localhost:8091')).toMatchObject({ url: 'http://localhost:8091/api/run-reports', unreachable: true }) // prettier-ignore
    expect(at('http://x.example.com')).toMatchObject({ unencrypted: true })
  })

  it.each(['localhost:8091', 'ftp://x.example.com', 'https://u:p@x.example.com'])(
    'refuses the override %s at startup',
    (override) => {
      expect(() => runReportsAt({ override, publicUrl: undefined }, SECRET)).toThrow('RUN_REPORT_URL') // prettier-ignore
    },
  )

  it('warns a deploy of an address that can not be reached, or is not encrypted', () => {
    expect(reportWarnings(REPORTS)).toEqual([])
    expect(reportWarnings({ ...REPORTS, unreachable: true })).toEqual([REPORTS_UNREACHABLE])
    expect(reportWarnings({ ...REPORTS, unencrypted: true })).toEqual([REPORTS_UNENCRYPTED])
  })
})

describe('POST /api/run-reports', () => {
  let background: Promise<unknown>[]
  let app: ReturnType<typeof createTestApp>
  let mine: ReturnType<typeof claims>
  let token: string
  let now: number

  beforeEach(async () => {
    resetStore()
    vi.restoreAllMocks()
    background = []
    now = Date.now()
    app = createTestApp({ runReports: REPORTS, runInBackground: (work) => background.push(work) })
    mine = claims()
    token = await signReportToken(SECRET, mine)
    // The key this token was made with is the workflow's on that account, as its deploy's is.
    seedReportKey('wf-1', mine.connectionId, mine.key)
    await mockDb.createWorkflow({ id: 'wf-1', projectId: TEST_PROJECT_ID, createdBy: TEST_USER_ID, name: 'My Flow' }) // prettier-ignore
  })

  interface Sending {
    signedWith?: string
    kind?: SignedKind
    at?: number
    /** What is sent in place of what was signed. */
    sent?: string
    headers?: Record<string, string>
  }
  const send = async (body: unknown, how: Sending = {}) => {
    const text = typeof body === 'string' ? body : JSON.stringify(body)
    const headers = await signedHeaders(
      reportCredentials(how.signedWith ?? token)!,
      how.kind ?? 'run-report',
      text,
      how.at ?? Date.now(),
    )
    return app.request('/api/run-reports', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json', ...how.headers },
      body: how.sent ?? text,
    })
  }
  const delivery = (more: Partial<RunDelivery> = {}) => runDelivery(now, more)
  const run = async () =>
    (await mockDb.listRunsByWorkflow('wf-1', { limit: 10 }).then((page) => page.data))[0]

  it('takes a delivery under its token’s own workflow, account and version, and says how far', async () => {
    const record = vi.spyOn(mockDb, 'recordRunDelivery')
    const res = await send(delivery({ rev: 7, workflow: 'someone-elses', steps: [deliveredStep('fetch', now)] })) // prettier-ignore
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ rev: 7 })
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        ...mine,
        instanceId: 'order-42',
        status: 'running',
        generation: now - 5_000,
        steps: [expect.objectContaining({ stepName: 'fetch', stepIndex: 1, status: 'complete' })],
      }),
    )
    expect(await run()).toMatchObject({ instanceId: 'order-42', status: 'running', connectionId: mine.connectionId }) // prettier-ignore
  })

  it.each<[string, () => Promise<Sending> | Sending]>([
    [
      'another install’s token',
      async () => ({ signedWith: await signReportToken('another', mine) }),
    ],
    ['a body changed after it was signed', () => ({ sent: JSON.stringify(delivery({ runId: 'order-43' })) })], // prettier-ignore
    ['one signed too long ago', () => ({ at: Date.now() - 6 * 60_000 })],
    ['one signed as a call to a Worker', () => ({ kind: 'flush' })],
    ['one with no signature', () => ({ headers: { 'x-awaitstep-signature': '' } })],
    ['claims its signature was not made for', () => ({ headers: { 'x-awaitstep-key': Buffer.from(JSON.stringify({ ...mine, workflowId: 'wf-2' })).toString('base64url') } })], // prettier-ignore
  ])('refuses %s', async (_what, how) => {
    const record = vi.spyOn(mockDb, 'recordRunDelivery')
    expect((await send(delivery(), await how())).status).toBe(401)
    expect(record).not.toHaveBeenCalled()
  })

  it('refuses a token as a bearer: the token itself never travels', async () => {
    const res = await app.request('/api/run-reports', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(delivery()),
    })
    expect(res.status).toBe(401)
  })

  it.each([
    ['no JSON', '{', 400],
    ['the old start report', { type: 'start', instanceId: 'i-1' }, 400],
    ['a run id no provider gives', delivery({ runId: '../x' }), 400],
    ['a status no run has', delivery({ status: 'done' as never }), 400],
    ['a step twice', delivery({ steps: [deliveredStep('a', 0), deliveredStep('a', 0)] }), 400],
    ['a body past a delivery’s length', 'x'.repeat(600 * 1024 + 1), 413],
  ])('takes nothing of %s', async (_what, body, status) => {
    const record = vi.spyOn(mockDb, 'recordRunDelivery')
    expect((await send(body)).status).toBe(status)
    expect(record).not.toHaveBeenCalled()
  })

  it('refuses a key that no longer holds, and asks a workflow over its new runs to come back', async () => {
    const record = vi.spyOn(mockDb, 'recordRunDelivery')
    record.mockResolvedValueOnce({ taken: false, why: 'key' })
    expect((await send(delivery())).status).toBe(401)
    record.mockResolvedValueOnce({ taken: false, why: 'cap' })
    const capped = await send(delivery())
    expect(capped.status).toBe(429)
    expect(capped.headers.get('retry-after')).toBe('60')
  })

  // Refused, such a delivery was sent again for 30 days by the Worker left running: about 500 requests a run.
  it('answers a delivery for a deleted workflow as taken, so its tracker stops sending it', async () => {
    vi.spyOn(mockDb, 'recordRunDelivery').mockResolvedValueOnce({ taken: false, why: 'gone' })
    const answer = await send(delivery())
    expect(answer.status).toBe(202)
    expect(await answer.json()).toEqual({ rev: delivery().rev })
  })

  it('is limited per key, and one taken back uses up no other’s', async () => {
    app = createTestApp({ runReports: { ...REPORTS, perMinute: 3 }, runInBackground: () => {} })
    const all = await Promise.all(Array.from({ length: 3 }, () => send(delivery())))
    expect(all.every((res) => res.status === 202)).toBe(true)
    const over = await send(delivery())
    expect(over.status).toBe(429)
    expect(over.headers.get('retry-after')).toBe('60')
    seedReportKey('wf-1', mine.connectionId, 'its-next-key')
    const other = await signReportToken(SECRET, { ...mine, key: 'its-next-key' })
    expect((await send(delivery(), { signedWith: other })).status).toBe(202)
  })

  // The budget above is one copy's own count; on Workers every isolate has one, so a deploy was let through
  // its limit once for each isolate that answered.
  it('is limited by the count every copy of the app shares, by the deploy’s key', async () => {
    const taken: string[] = []
    const shared = {
      take: async (key: string) => {
        taken.push(key)
        return taken.length <= 2
      },
    }
    app = createTestApp({
      runReports: REPORTS,
      runInBackground: () => {},
      sharedLimits: { runReports: shared },
    })
    expect((await send(delivery())).status).toBe(202)
    expect((await send(delivery())).status).toBe(202)
    const over = await send(delivery())
    expect(over.status).toBe(429)
    expect(over.headers.get('retry-after')).toBe('60')
    expect(new Set(taken)).toEqual(new Set([mine.key]))
    // One with no valid signature is refused before it is counted against anyone.
    const anothers = await signReportToken('another', mine)
    expect((await send(delivery(), { signedWith: anothers })).status).toBe(401)
    expect(taken).toHaveLength(3)
  })

  it('is not there when this install’s deploys report nothing', async () => {
    app = createTestApp()
    expect((await send(delivery())).status).toBe(404)
  })

  describe('a run that failed', () => {
    const threw = { name: 'TypeError', message: 'no such order' }
    const failed = () =>
      delivery({
        runRev: 2,
        status: 'errored',
        endedBy: 'workflow',
        endedAt: now - 1_000,
        error: threw,
        steps: [deliveredStep('charge', now, { status: 'errored', error: threw })],
      })

    it('is told to its workflow’s watchers by the delivery that says so, once', async () => {
      await send(delivery())
      expect(sentNotifications()).toEqual([])
      expect((await send(failed())).status).toBe(202)
      await Promise.all(background)
      expect(sentNotifications()).toHaveLength(1)
      expect(sentNotifications()[0]).toMatchObject({ event: 'run.failed', meta: { workflow: 'My Flow', step: 'charge' } }) // prettier-ignore
      await send(failed())
      await Promise.all(background)
      expect(sentNotifications()).toHaveLength(1)
      expect(await run()).toMatchObject({ status: 'errored', error: JSON.stringify(threw) })
    })

    it('is taken though telling of it fails', async () => {
      vi.spyOn(mockDb, 'getRunFailure').mockRejectedValue(new Error('down'))
      expect((await send(failed())).status).toBe(202)
      await expect(Promise.all(background)).resolves.toBeDefined()
    })
  })
})

// A provider whose own runtime hosts its runs' trackers hands their deliveries over by a way of its own (a
// queue): no deploy's key vouches for them, and whoever hands them over says whose runs they are.
describe('deliveries from the app’s own runtime', () => {
  let now: number
  const of = {
    organizationId: TEST_ORG_ID,
    workflowId: 'wf-1',
    connectionId: 'conn-own',
    versionId: 'v-1',
    versionNumber: 1,
  }
  const own = (delivery: unknown, more: Partial<OwnRunDelivery> = {}): OwnRunDelivery => ({
    ...of,
    delivery,
    ...more,
  })
  const take = (...deliveries: OwnRunDelivery[]) =>
    takeOwnDeliveries({ db: mockDb, emails: undefined }, deliveries, now)
  const started = () =>
    mockDb.createRun({ id: 'run-1', workflowId: 'wf-1', versionId: 'v-1', versionNumber: 1, connectionId: 'conn-own', instanceId: 'order-42', status: 'queued', trigger: 'api' }) // prettier-ignore
  const run = async () =>
    (await mockDb.listRunsByWorkflow('wf-1', { limit: 10 }).then((page) => page.data))[0]

  beforeEach(async () => {
    resetStore()
    vi.restoreAllMocks()
    now = Date.now()
    await mockDb.createWorkflow({ id: 'wf-1', projectId: TEST_PROJECT_ID, createdBy: TEST_USER_ID, name: 'My Flow' }) // prettier-ignore
    await mockDb.createConnection({ id: 'conn-own', organizationId: TEST_ORG_ID, createdBy: TEST_USER_ID, provider: 'cloudflare', name: 'Own', credentials: '{}' }) // prettier-ignore
  })

  it('are written onto the runs their starts recorded, with no key asked for, each answered in order', async () => {
    await started()
    const record = vi.spyOn(mockDb, 'recordRunDelivery')
    const taken = await take(
      own(runDelivery(now, { steps: [deliveredStep('fetch', now)] })),
      own({ not: 'a delivery' }),
      // Checked as a signed one is, down to an id no provider gives a run.
      own(runDelivery(now, { runId: '../x' })),
      own(runDelivery(now, { runId: 'never-started' })),
    )
    expect(taken).toEqual([
      { taken: true },
      { taken: false, why: 'malformed' },
      { taken: false, why: 'malformed' },
      // A delivery adds no run here: its run's start has not been recorded yet.
      { taken: false, why: 'unrecorded' },
    ])
    expect(record).toHaveBeenCalledTimes(2)
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ ...of, key: null, instanceId: 'order-42' }),
    )
    expect(await run()).toMatchObject({ id: 'run-1', instanceId: 'order-42', status: 'running' })
    expect((await mockDb.listRunsByWorkflow('wf-1', { limit: 10 })).data).toHaveLength(1)
  })

  it('answers null for one that could not be written now, and still takes the rest', async () => {
    await started()
    const real = mockDb.recordRunDelivery.bind(mockDb)
    vi.spyOn(mockDb, 'recordRunDelivery').mockImplementation(async (record) => {
      if (record.instanceId === 'order-43') throw new Error('the database is away')
      return real(record)
    })
    expect(await take(own(runDelivery(now, { runId: 'order-43' })), own(runDelivery(now)))).toEqual(
      [null, { taken: true }],
    )
  })

  it('have told a failed run’s watchers by the time they are answered, once', async () => {
    await started()
    const threw = { name: 'TypeError', message: 'no such order' }
    const failed = runDelivery(now, {
      runRev: 2,
      status: 'errored',
      endedBy: 'workflow',
      endedAt: now - 1_000,
      error: threw,
      steps: [deliveredStep('charge', now, { status: 'errored', error: threw })],
    })
    expect(await take(own(failed))).toEqual([{ taken: true }])
    // Nothing is left running behind the answer: a queue's batch ends with it.
    expect(sentNotifications()).toHaveLength(1)
    expect(sentNotifications()[0]).toMatchObject({ event: 'run.failed', meta: { workflow: 'My Flow', step: 'charge' } }) // prettier-ignore
    await take(own(failed))
    expect(sentNotifications()).toHaveLength(1)
    // Telling that fails costs the delivery nothing.
    vi.spyOn(mockDb, 'getRunFailure').mockRejectedValue(new Error('down'))
    await mockDb.createRun({ id: 'run-2', workflowId: 'wf-1', versionId: 'v-1', versionNumber: 1, connectionId: 'conn-own', instanceId: 'order-44', status: 'queued', trigger: 'api' }) // prettier-ignore
    expect(await take(own({ ...failed, runId: 'order-44' }))).toEqual([{ taken: true }])
  })

  // A queue hands over what it has, and a run's deliveries that were handed back come together with its
  // newest one. Written at once, each would find the run as it was before the other.
  it('are written one after the other for one run, in the order given, and side by side for different runs', async () => {
    await started()
    await mockDb.createRun({ id: 'run-2', workflowId: 'wf-1', versionId: 'v-1', versionNumber: 1, connectionId: 'conn-own', instanceId: 'order-43', status: 'queued', trigger: 'api' }) // prettier-ignore
    const real = mockDb.recordRunDelivery.bind(mockDb)
    const writing = new Map<string, number>()
    const most = { ofOneRun: 0, atOnce: 0 }
    const order: string[] = []
    vi.spyOn(mockDb, 'recordRunDelivery').mockImplementation(async (record) => {
      order.push(`${record.instanceId}:${record.runRev}`)
      writing.set(record.instanceId, (writing.get(record.instanceId) ?? 0) + 1)
      most.ofOneRun = Math.max(most.ofOneRun, writing.get(record.instanceId)!)
      most.atOnce = Math.max(
        most.atOnce,
        [...writing.values()].reduce((a, b) => a + b, 0),
      )
      await new Promise((resolve) => setTimeout(resolve, 5))
      try {
        return await real(record)
      } finally {
        writing.set(record.instanceId, writing.get(record.instanceId)! - 1)
      }
    })
    const threw = { name: 'Error', message: 'boom' }
    const failed = (rev: number) =>
      runDelivery(now, { rev, runRev: rev, status: 'errored', endedBy: 'workflow', endedAt: now - 1_000, error: threw }) // prettier-ignore
    const taken = await take(
      own(runDelivery(now, { rev: 1, runRev: 1 })),
      own(runDelivery(now, { runId: 'order-43', rev: 1, runRev: 1 })),
      own(failed(2)),
      own(failed(3)),
    )
    expect(taken).toEqual([{ taken: true }, { taken: true }, { taken: true }, { taken: true }])
    expect(most).toEqual({ ofOneRun: 1, atOnce: 2 })
    expect(order.filter((o) => o.startsWith('order-42'))).toEqual(['order-42:1', 'order-42:2', 'order-42:3']) // prettier-ignore
    // Told once that it failed, though two deliveries said so.
    expect(sentNotifications()).toHaveLength(1)
  })

  it('change nothing for a workflow that is not the organization’s', async () => {
    await started()
    expect(await take(own(runDelivery(now), { organizationId: 'org-other' }))).toEqual([
      { taken: false, why: 'key' },
    ])
    expect(await run()).toMatchObject({ status: 'queued' })
  })
})
