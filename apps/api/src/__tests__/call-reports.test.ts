import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CALL_REPORT_KIND,
  REPORT_KIND_HEADER,
  reportCredentials,
  signedHeaders,
  type CallReport,
  type SignedKind,
} from '@awaitstep/sdk'
import type * as ProviderResolver from '../lib/provider-resolver.js'
import {
  CALL_TICKET_FRESH_MS,
  readCallTicket,
  signCallTicket,
  type CallTicket,
} from '../lib/call-ticket.js'
import { CALL_REPORT_FRESH_MS } from '../lib/call-reports.js'
import { signReportToken } from '../lib/run-report-token.js'
import {
  createTestApp,
  mockDb,
  recordedRuns,
  resetStore,
  seedReportKey,
  sentNotifications,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'
import { settingsFor } from './fixtures/deploy-settings.js'

// A function that reports its own calls, and the app's half of it: the reports it takes, and the calls it
// makes to such a function, which it records itself. The provider is real except for the outbound HTTP call.

const SECRET = 'a-test-secret'
const REPORTS = { url: 'https://api.example.com/api/run-reports', secret: SECRET }

const fetched = vi.hoisted(() => ({
  tickets: [] as Array<string | null>,
  fail: false,
  status: 200,
}))

vi.mock('../lib/provider-resolver.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderResolver>()
  const { callFunction } = await import('@awaitstep/provider-cloudflare')
  const { CALL_TICKET_HEADER } = await import('@awaitstep/sdk')
  return {
    ...actual,
    resolveProvider: (...args: Parameters<typeof actual.resolveProvider>) => {
      const adapter = actual.resolveProvider(...args)
      return new Proxy(adapter, {
        get(target, property, receiver) {
          if (property === 'callFunction') {
            return (request: Parameters<typeof callFunction>[0]) =>
              callFunction(request, (async (_url: string, init: RequestInit) => {
                if (fetched.fail) throw new TypeError('fetch failed')
                fetched.tickets.push(new Headers(init.headers).get(CALL_TICKET_HEADER))
                return new Response('{"city":"Paris"}', {
                  status: fetched.status,
                  headers: { 'content-type': 'application/json' },
                })
              }) as unknown as typeof fetch)
          }
          const value = Reflect.get(target, property, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
})

const claims = {
  organizationId: TEST_ORG_ID,
  workflowId: 'fn-1',
  connectionId: 'conn-1',
  versionId: 'v-1',
  versionNumber: 1,
  key: 'dep-live',
}

let background: Promise<unknown>[]
let app: ReturnType<typeof createTestApp>
let token: string
let now: number

beforeEach(async () => {
  resetStore()
  vi.restoreAllMocks()
  Object.assign(fetched, { tickets: [], fail: false, status: 200 })
  background = []
  now = Date.now()
  app = createTestApp({ runReports: REPORTS, runInBackground: (work) => background.push(work) })
  token = await signReportToken(SECRET, claims)
  seedReportKey('fn-1', 'conn-1', claims.key)
  await mockDb.createWorkflow({
    id: 'fn-1',
    projectId: TEST_PROJECT_ID,
    createdBy: TEST_USER_ID,
    name: 'Normalise address',
    kind: 'script',
  })
  await mockDb.createConnection({
    id: 'conn-1',
    organizationId: TEST_ORG_ID,
    createdBy: TEST_USER_ID,
    provider: 'cloudflare',
    name: 'Production',
    credentials: JSON.stringify({ accountId: 'acct', apiToken: 'token' }),
  })
})

const report = (more: Partial<CallReport> = {}): CallReport => ({
  v: 1,
  runId: 'call_abcdefghijkl',
  ticket: null,
  trigger: 'direct',
  startedAt: now - 1_200,
  durationMs: 1_000,
  params: '{"city":"paris"}',
  contentType: 'application/json',
  responseStatus: 200,
  statusText: 'OK',
  output: '{"city":"Paris"}',
  error: null,
  ...more,
})

interface Sending {
  kind?: SignedKind
  /** Left out: the request does not say it is a call's report. */
  unmarked?: boolean
}
async function send(body: unknown, how: Sending = {}) {
  const text = JSON.stringify(body)
  const headers = await signedHeaders(reportCredentials(token)!, how.kind ?? 'call-report', text)
  return app.request('/api/run-reports', {
    method: 'POST',
    headers: {
      ...headers,
      'content-type': 'application/json',
      ...(!how.unmarked && { [REPORT_KIND_HEADER]: CALL_REPORT_KIND }),
    },
    body: text,
  })
}

const ticketFor = (more: Partial<CallTicket> = {}, secret = SECRET) =>
  signCallTicket(secret, { workflowId: 'fn-1', at: now, ...more })

describe('a function’s report of one of its own calls', () => {
  it.each(['schedule', 'workflow', 'direct'] as const)(
    'is recorded as a run, with how it was started (%s)',
    async (trigger) => {
      expect((await send(report({ trigger }))).status).toBe(202)
      expect(recordedRuns('fn-1')).toEqual([
        expect.objectContaining({
          instanceId: 'call_abcdefghijkl',
          connectionId: 'conn-1',
          versionId: 'v-1',
          trigger,
          status: 'complete',
          params: '{"city":"paris"}',
          contentType: null,
          output: '{"city":"Paris"}',
          responseStatus: 200,
          durationMs: 1_000,
          error: null,
        }),
      ])
      await Promise.all(background)
      expect(sentNotifications()).toEqual([])
    },
  )

  it('keeps a body that is not JSON as text, with its type', async () => {
    await send(report({ params: 'city=paris', contentType: 'text/plain' }))
    expect(recordedRuns('fn-1')[0]).toMatchObject({
      params: JSON.stringify('city=paris'),
      contentType: 'text/plain',
    })
  })

  it.each([
    [
      'an answer that is not 2xx',
      { responseStatus: 500, statusText: 'Internal Server Error' },
      { name: 'HttpStatus', message: 'Answered 500 Internal Server Error' },
    ],
    [
      'a call that threw',
      { responseStatus: null, statusText: '', output: null, error: { name: 'TypeError', message: 'x is not a function' } }, // prettier-ignore
      { name: 'TypeError', message: 'x is not a function' },
    ],
  ])('records %s as failed and tells the function’s watchers, once', async (_what, said, error) => {
    await send(report({ trigger: 'schedule', ...said }))
    await Promise.all(background)
    expect(recordedRuns('fn-1')[0]).toMatchObject({
      status: 'errored',
      error: JSON.stringify(error),
    })
    expect(sentNotifications()).toHaveLength(1)
    expect(sentNotifications()[0]).toMatchObject({ event: 'run.failed', meta: { workflow: 'Normalise address', call: true } }) // prettier-ignore
    // The same report again changes nothing and tells no one.
    expect((await send(report({ trigger: 'schedule', ...said }))).status).toBe(202)
    await Promise.all(background)
    expect(recordedRuns('fn-1')).toHaveLength(1)
    expect(sentNotifications()).toHaveLength(1)
  })

  it.each([
    ['a 4xx to a request that reached its URL', { trigger: 'direct', responseStatus: 404 }, 0],
    ['a 4xx to another workflow', { trigger: 'workflow', responseStatus: 422 }, 0],
    ['a 5xx to a request that reached its URL', { trigger: 'direct', responseStatus: 502 }, 1],
    ['a 4xx on a schedule, which no caller can put right', { trigger: 'schedule', responseStatus: 404 }, 1], // prettier-ignore
  ] as const)(
    'records %s as failed, and tells watchers only of the function’s own failures',
    async (_what, said, told) => {
      await send(report(said))
      await Promise.all(background)
      expect(recordedRuns('fn-1')[0]).toMatchObject({ status: 'errored', responseStatus: said.responseStatus }) // prettier-ignore
      expect(sentNotifications()).toHaveLength(told)
    },
  )

  // The room a function's reports have in a minute is counted by this clock, never the report's.
  it('records the run as of when the report was taken, whenever it says the call began', async () => {
    await send(report({ startedAt: now - 10 * 60_000, durationMs: 10 * 60_000 - 200 }))
    const [run] = recordedRuns('fn-1')
    expect(Date.parse(run!.createdAt)).toBeGreaterThanOrEqual(now)
    expect(run).toMatchObject({ durationMs: 10 * 60_000 - 200 })
  })

  // A Worker's clock stands still while its code runs: 0 is "not measured", never "instant".
  it('keeps no duration for a call whose own clock counted none', async () => {
    await send(report({ durationMs: 0 }))
    expect(recordedRuns('fn-1')[0]).toMatchObject({ durationMs: null, status: 'complete' })
  })

  it('keeps no second run of a call the app made, whose report hands the app’s ticket back', async () => {
    expect((await send(report({ ticket: await ticketFor() }))).status).toBe(202)
    expect(recordedRuns('fn-1')).toEqual([])
  })

  it.each([
    ['signed by someone else', () => ticketFor({}, 'another-secret')],
    ['another function’s', () => ticketFor({ workflowId: 'fn-2' })],
    ['from long ago', () => ticketFor({ at: now - CALL_TICKET_FRESH_MS - 60_000 })],
    ['no ticket at all', async () => 'made.up'],
  ])(
    'records a call whose ticket is %s, as any other that reached the function',
    async (_what, ticket) => {
      expect((await send(report({ ticket: await ticket() }))).status).toBe(202)
      expect(recordedRuns('fn-1')).toEqual([
        expect.objectContaining({ instanceId: 'call_abcdefghijkl', trigger: 'direct' }),
      ])
    },
  )

  it.each([
    ['signed as a run delivery', report(), { kind: 'run-report' as const }, 401],
    ['that does not say it is a call’s', report(), { unmarked: true }, 401],
    ['that is no report', { ...report(), trigger: 'api' }, {}, 400],
    ['with an id that is not a call’s', report({ runId: 'order-42' }), {}, 400],
    ['of a call that ended long ago', report({ startedAt: Date.now() - CALL_REPORT_FRESH_MS - 60_000 }), {}, 400], // prettier-ignore
  ])('refuses one %s', async (_what, body, how, status) => {
    expect((await send(body, how)).status).toBe(status)
    expect(recordedRuns('fn-1')).toEqual([])
  })

  it('refuses one whose key was taken back', async () => {
    seedReportKey('fn-1', 'conn-1', 'dep-newer')
    expect((await send(report())).status).toBe(401)
    expect(recordedRuns('fn-1')).toEqual([])
  })
})

describe('a call the app makes to a function', () => {
  const call = () =>
    app.request(`/api/workflows/fn-1/call?projectId=${TEST_PROJECT_ID}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ connectionId: 'conn-1', body: '{"city":"paris"}' }),
    })

  beforeEach(async () => {
    await mockDb.createDeployment({
      id: 'dep-live',
      workflowId: 'fn-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      serviceName: 'svc',
      serviceUrl: 'https://fn.acme.workers.dev',
      configSnapshot: settingsFor('https://fn.acme.workers.dev'),
      status: 'success',
    })
  })

  it.each([
    ['the function answered', {}, 'complete'],
    ['what answered failed', { status: 503 }, 'errored'],
    ['no answer came', { fail: true }, 'errored'],
  ])(
    'records the call itself, under the run it answers with, when %s',
    async (_what, how, status) => {
      Object.assign(fetched, how)
      const res = await call()
      const { runId } = (await res.json()) as { runId: string }
      expect(recordedRuns('fn-1')).toEqual([
        expect.objectContaining({ id: runId, trigger: 'dashboard', status }),
      ])
    },
  )

  it('says the call is its own, so the function’s report of it adds no second run', async () => {
    await call()
    const ticket = fetched.tickets[0]!
    expect(await readCallTicket(SECRET, ticket)).toMatchObject({ workflowId: 'fn-1' })
    expect((await send(report({ ticket }))).status).toBe(202)
    expect(recordedRuns('fn-1')).toHaveLength(1)
    expect(recordedRuns('fn-1')[0]).toMatchObject({ trigger: 'dashboard' })
  })

  it('sends no ticket where deploys report nowhere', async () => {
    app = createTestApp()
    const res = await call()
    const { runId } = (await res.json()) as { runId: string }
    expect(fetched.tickets).toEqual([null])
    expect(recordedRuns('fn-1')).toEqual([expect.objectContaining({ id: runId })])
  })
})
