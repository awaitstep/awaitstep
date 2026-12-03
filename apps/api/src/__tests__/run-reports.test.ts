import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runReportsAt } from '../lib/run-report-address.js'
import { readReportToken, signReportToken } from '../lib/run-report-token.js'
import {
  createTestApp,
  endUnconfirmed,
  mockDb,
  resetStore,
  sentNotifications,
  TEST_ORG_ID,
} from './helpers.js'
import type { EndedRun, ReadEndedRun } from '../lib/ended-runs.js'
import * as endedRuns from '../lib/ended-runs.js'

const SECRET = 'a-test-secret'
const REPORTS = { url: 'https://api.example.com/api/run-reports', secret: SECRET }

let connections = 0
const claims = () => ({
  organizationId: TEST_ORG_ID,
  workflowId: 'wf-1',
  // Its own: the reads a report makes are counted per account, for the whole file.
  connectionId: `conn-${++connections}`,
  versionId: 'v-1',
  versionNumber: 1,
  key: `key-${connections}`,
})

describe('a report token', () => {
  it('gives back what it was signed for, and nothing signed otherwise', async () => {
    const mine = claims()
    const token = await signReportToken(SECRET, mine)
    expect(await readReportToken(SECRET, token)).toEqual(mine)
    expect(await readReportToken('another', token)).toBeNull()
    const [, signature] = token.split('.')
    const forged = Buffer.from(JSON.stringify({ ...mine, workflowId: 'wf-2' })).toString(
      'base64url',
    )
    expect(await readReportToken(SECRET, `${forged}.${signature}`)).toBeNull()
  })

  it.each(['', 'x', '.', 'a.b', 'a.b.c', '.sig'])('is not %j', async (token) => {
    expect(await readReportToken(SECRET, token)).toBeNull()
  })
})

describe('where reports are sent', () => {
  it.each([
    ['https://flows.example.com', 'https://flows.example.com/api/run-reports'],
    ['https://example.com/awaitstep/', 'https://example.com/awaitstep/api/run-reports'],
    ['https://203.0.113.9', 'https://203.0.113.9/api/run-reports'],
    [undefined, undefined],
    ['not a url', undefined],
    ['http://flows.example.com', undefined],
    ['https://localhost:3000', undefined],
    ['https://app.localhost', undefined],
    ['https://127.0.0.1', undefined],
    ['https://10.1.2.3', undefined],
    ['https://172.20.0.2', undefined],
    ['https://192.168.1.4', undefined],
    ['https://100.100.1.1', undefined],
    ['https://[::1]', undefined],
    ['https://[fd00::1]', undefined],
    ['https://awaitstep', undefined],
    ['https://awaitstep.local', undefined],
    ['https://awaitstep.internal', undefined],
    ['https://awaitstep.test', undefined],
  ])('of a public address %s: %s', (publicUrl, url) => {
    expect(runReportsAt({ override: undefined, publicUrl }, SECRET)?.url).toBe(url)
  })

  it('is the override’s as it is, local or not', () => {
    const at = runReportsAt(
      { override: 'http://localhost:8091', publicUrl: 'https://flows.example.com' },
      SECRET,
    )
    expect(at).toEqual({ url: 'http://localhost:8091/api/run-reports', secret: SECRET })
  })

  it.each([
    'localhost:8091',
    'ftp://x.example.com',
    'http://x.example.com',
    'https://u:p@x.example.com',
  ])('refuses %s at startup', (override) => {
    expect(() => runReportsAt({ override, publicUrl: undefined }, SECRET)).toThrow('RUN_REPORT_URL')
  })
})

describe('POST /api/run-reports', () => {
  let background: Promise<unknown>[]
  let queued: { run: EndedRun; read: ReadEndedRun }[]
  const queue = {
    add: async (run: EndedRun, read: ReadEndedRun) => void queued.push({ run, read }),
  }
  let app: ReturnType<typeof createTestApp>
  let mine: ReturnType<typeof claims>
  let token: string

  beforeEach(async () => {
    resetStore()
    vi.restoreAllMocks()
    background = []
    queued = []
    app = createTestApp({
      runReports: REPORTS,
      runInBackground: (work) => background.push(work),
      endedRuns: queue,
    })
    mine = claims()
    token = await signReportToken(SECRET, mine)
  })
  const send = (body: unknown, bearer = token) =>
    app.request('/api/run-reports', {
      method: 'POST',
      headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })

  it('records a start under the token’s own workflow, account and version', async () => {
    const record = vi.spyOn(mockDb, 'recordReportedRun')
    const res = await send({ type: 'start', instanceId: 'order-42', workflowId: 'wf-2' })
    expect(res.status).toBe(204)
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ ...mine, instanceId: 'order-42', type: 'start' }),
    )
    expect(queued).toEqual([])
  })

  it.each([
    ['no token', 'x'],
    ['a forged one', 'a.b'],
  ])('refuses %s', async (_what, bearer) => {
    expect((await send({ type: 'start', instanceId: 'i-1' }, bearer)).status).toBe(401)
  })

  it('refuses a token whose key no longer holds', async () => {
    vi.spyOn(mockDb, 'recordReportedRun').mockResolvedValue(null)
    expect((await send({ type: 'end', instanceId: 'i-1', status: 'complete' })).status).toBe(401)
    expect(queued).toEqual([])
  })

  it.each([
    ['another type', { type: 'pause', instanceId: 'i-1' }, 422],
    ['an id no provider gives', { type: 'start', instanceId: '../x' }, 422],
    ['an end that doesn’t say how', { type: 'end', instanceId: 'i-1' }, 422],
    ['an end no run has', { type: 'end', instanceId: 'i-1', status: 'paused' }, 422],
    [
      'an error past its length',
      {
        type: 'end',
        instanceId: 'i-1',
        status: 'errored',
        error: { name: 'E', message: 'x'.repeat(501) },
      },
      422,
    ],
    ['no JSON', '{', 400],
    ['a long body', { type: 'start', instanceId: 'i-1', more: 'x'.repeat(1_100) }, 413],
  ])('takes nothing of %s', async (_what, body, status) => {
    const record = vi.spyOn(mockDb, 'recordReportedRun')
    expect((await send(body)).status).toBe(status)
    expect(record).not.toHaveBeenCalled()
  })

  it('is limited per key, and one taken back uses up no other’s', async () => {
    vi.spyOn(mockDb, 'recordReportedRun').mockResolvedValue({
      id: 'r',
      status: 'running',
      endUnconfirmed: false,
    })
    app = createTestApp({ runReports: { ...REPORTS, perMinute: 3 }, runInBackground: () => {} })
    const report = { type: 'start', instanceId: 'i-1' }
    const all = await Promise.all(Array.from({ length: 3 }, () => send(report)))
    expect(all.every((res) => res.status === 204)).toBe(true)
    expect((await send(report)).status).toBe(429)
    const other = await signReportToken(SECRET, { ...mine, key: 'its-next-key' })
    expect((await send(report, other)).status).toBe(204)
  })

  it('is not there when this install’s deploys report nothing', async () => {
    const off = createTestApp()
    const res = await off.request('/api/run-reports', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'start', instanceId: 'i-1' }),
    })
    expect(res.status).toBe(401)
  })

  describe('the end of a run', () => {
    const threw = { name: 'TypeError', message: 'no such order' }

    it.each([
      ['complete', undefined],
      ['errored', threw],
    ] as const)('is saved as %s, to be confirmed, and the run queued', async (status, error) => {
      await send({ type: 'start', instanceId: 'i-1' })
      const res = await send({ type: 'end', instanceId: 'i-1', status, ...(error && { error }) })
      expect(res.status).toBe(204)
      const [run] = await mockDb.listRunsByWorkflow('wf-1', { limit: 10 }).then((page) => page.data)
      expect(run).toMatchObject({ status })
      expect(endUnconfirmed(run!.id)).toBe(true)
      await Promise.all(background)
      expect(queued.map((one) => one.run)).toEqual([
        {
          runId: run!.id,
          workflowId: 'wf-1',
          organizationId: TEST_ORG_ID,
          connectionId: mine.connectionId,
        },
      ])
      // Nobody is told of a failure until its provider has it.
      expect(sentNotifications()).toEqual([])
    })

    it('keeps what was thrown with a failed run', async () => {
      const record = vi.spyOn(mockDb, 'recordReportedRun')
      await send({ type: 'end', instanceId: 'i-1', status: 'errored', error: threw })
      const told = record.mock.calls[0]![0]
      expect(told).toMatchObject({ type: 'end', status: 'errored', error: JSON.stringify(threw) })
    })

    it('queues a read when said again of a run that had ended', async () => {
      // One set going again outside AwaitStep ends a second time: only its provider knows how.
      await send({ type: 'end', instanceId: 'i-1', status: 'errored', error: threw })
      expect((await send({ type: 'end', instanceId: 'i-1', status: 'complete' })).status).toBe(204)
      expect(queued).toHaveLength(2)
      expect(queued[1]!.run.runId).toBe(queued[0]!.run.runId)
    })

    it('reads a run again only so often once its end was confirmed, however often that is said', async () => {
      await send({ type: 'end', instanceId: 'i-1', status: 'complete' })
      await mockDb.confirmRunEnd(queued[0]!.run.runId, 'complete')
      const again = { type: 'end', instanceId: 'i-1', status: 'errored' }
      for (let n = 0; n < 15; n++) expect((await send(again)).status).toBe(204)
      expect(queued).toHaveLength(1 + 10)
      // Another run's end, still to be confirmed, is not one of those.
      await send({ type: 'end', instanceId: 'i-2', status: 'complete' })
      expect(queued).toHaveLength(1 + 10 + 1)
    })

    it('hands the queue a read of that run', async () => {
      const read = vi.spyOn(endedRuns, 'readEndedRun').mockResolvedValue(true)
      await send({ type: 'end', instanceId: 'i-1', status: 'complete' })
      const [one] = queued as [(typeof queued)[number]]
      expect(await one.read()).toBe(true)
      expect(read).toHaveBeenCalledWith(mockDb, one.run, undefined)
    })

    it('answers the report though the queue refuses the run, which stays to be confirmed', async () => {
      app = createTestApp({
        runReports: REPORTS,
        runInBackground: (work) => background.push(work),
        endedRuns: { add: () => Promise.reject(new Error('full')) },
      })
      const res = await send({ type: 'end', instanceId: 'i-1', status: 'errored', error: threw })
      expect(res.status).toBe(204)
      await expect(Promise.all(background)).resolves.toBeDefined()
      const [run] = await mockDb.listRunsByWorkflow('wf-1', { limit: 10 }).then((page) => page.data)
      expect(endUnconfirmed(run!.id)).toBe(true)
      expect(sentNotifications()).toEqual([])
    })
  })
})
