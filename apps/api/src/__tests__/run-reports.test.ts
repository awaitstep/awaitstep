import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runReportsAt } from '../lib/run-report-address.js'
import { readReportToken, signReportToken } from '../lib/run-report-token.js'
import { createTestApp, mockDb, resetStore, TEST_ORG_ID } from './helpers.js'
import * as runSync from '../lib/run-sync.js'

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
  let app: ReturnType<typeof createTestApp>
  let mine: ReturnType<typeof claims>
  let token: string

  beforeEach(async () => {
    resetStore()
    vi.restoreAllMocks()
    background = []
    app = createTestApp({ runReports: REPORTS, runInBackground: (work) => background.push(work) })
    mine = claims()
    token = await signReportToken(SECRET, mine)
  })
  afterEach(() => {
    vi.useRealTimers()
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
    const { at, checkAt } = record.mock.calls[0]![0]
    expect(Date.parse(checkAt) - Date.parse(at)).toBe(60_000)
    expect(background).toEqual([])
  })

  it.each([
    ['no token', 'x'],
    ['a forged one', 'a.b'],
  ])('refuses %s', async (_what, bearer) => {
    expect((await send({ type: 'start', instanceId: 'i-1' }, bearer)).status).toBe(401)
  })

  it('refuses a token whose key no longer holds', async () => {
    vi.spyOn(mockDb, 'recordReportedRun').mockResolvedValue(null)
    expect((await send({ type: 'end', instanceId: 'i-1' })).status).toBe(401)
    expect(background).toEqual([])
  })

  it.each([
    ['another type', { type: 'pause', instanceId: 'i-1' }, 422],
    ['an id no provider gives', { type: 'start', instanceId: '../x' }, 422],
    ['no JSON', '{', 400],
    ['a long body', { type: 'start', instanceId: 'i-1', more: 'x'.repeat(1_100) }, 413],
  ])('takes nothing of %s', async (_what, body, status) => {
    const record = vi.spyOn(mockDb, 'recordReportedRun')
    expect((await send(body)).status).toBe(status)
    expect(record).not.toHaveBeenCalled()
  })

  it('is limited per key, and one taken back uses up no other’s', async () => {
    vi.spyOn(mockDb, 'recordReportedRun').mockResolvedValue({ id: 'r', status: 'running' })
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
    const end = { type: 'end', instanceId: 'i-1' }
    const detail = (status: string) => ({ instanceId: 'i-1', status, steps: [] }) as never

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    })

    it('is read shortly after, and again when the provider didn’t have it', async () => {
      const read = vi
        .spyOn(runSync, 'syncRunById')
        .mockResolvedValueOnce(detail('running'))
        .mockResolvedValueOnce(detail('complete'))
      const record = vi.spyOn(mockDb, 'recordReportedRun')
      expect((await send(end)).status).toBe(204)
      expect(read).not.toHaveBeenCalled()
      const { at, checkAt } = record.mock.calls[0]![0]
      expect(Date.parse(checkAt) - Date.parse(at)).toBe(10_000)
      await vi.advanceTimersByTimeAsync(5_000)
      await Promise.all(background)
      expect(read).toHaveBeenCalledTimes(2)
      expect(read.mock.calls[0]!.slice(2, 4)).toEqual(['wf-1', TEST_ORG_ID])
    })

    it.each([
      ['has ended', () => Promise.resolve(detail('complete'))],
      ['is gone', () => Promise.resolve(null)],
      ['could not be read', () => Promise.reject(new Error('down'))],
    ])('is read once when the run %s', async (_what, answer) => {
      const read = vi.spyOn(runSync, 'syncRunById').mockImplementation(answer)
      await send(end)
      await vi.advanceTimersByTimeAsync(60_000)
      await expect(Promise.all(background)).resolves.toBeDefined()
      expect(read).toHaveBeenCalledTimes(1)
    })

    it.each(['errored', 'terminated'])('is read for a run recorded as %s', async (status) => {
      vi.spyOn(mockDb, 'recordReportedRun').mockResolvedValue({ id: 'r', status })
      const read = vi.spyOn(runSync, 'syncRunById').mockResolvedValue(detail('complete'))
      await send(end)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(read).toHaveBeenCalledTimes(1)
    })

    it('is not read for a run recorded as complete', async () => {
      vi.spyOn(mockDb, 'recordReportedRun').mockResolvedValue({ id: 'r', status: 'complete' })
      await send(end)
      expect(background).toEqual([])
    })

    it('is left to the due checks past an account’s share of reads', async () => {
      const read = vi.spyOn(runSync, 'syncRunById').mockResolvedValue(detail('complete'))
      for (const key of ['k-1', 'k-2', 'k-3']) {
        const its = await signReportToken(SECRET, { ...mine, key })
        await Promise.all(Array.from({ length: 45 }, () => send(end, its)))
      }
      await vi.advanceTimersByTimeAsync(10_000)
      await Promise.all(background)
      expect(read).toHaveBeenCalledTimes(100)
    })

    it('is read again ten times a minute for runs recorded as failed', async () => {
      vi.spyOn(mockDb, 'recordReportedRun').mockResolvedValue({ id: 'r', status: 'errored' })
      await Promise.all(Array.from({ length: 15 }, () => send(end)))
      expect(background).toHaveLength(10)
    })

    it('is left to the due checks past a workflow’s share of reads', async () => {
      const read = vi.spyOn(runSync, 'syncRunById').mockResolvedValue(detail('complete'))
      await Promise.all(Array.from({ length: 120 }, () => send(end)))
      await vi.advanceTimersByTimeAsync(10_000)
      await Promise.all(background)
      expect(read).toHaveBeenCalledTimes(50)
    })
  })
})
