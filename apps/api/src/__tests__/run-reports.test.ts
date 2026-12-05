import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reportCredentials, signedHeaders, type RunDelivery, type SignedKind } from '@awaitstep/sdk'
import {
  REPORTS_UNENCRYPTED,
  REPORTS_UNREACHABLE,
  reportWarnings,
  runReportsAt,
} from '../lib/run-report-address.js'
import { reportClaimsOf, reportSigningSecret, signReportToken } from '../lib/run-report-token.js'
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
