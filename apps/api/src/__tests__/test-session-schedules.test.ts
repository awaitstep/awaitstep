import { describe, it, expect, beforeEach } from 'vitest'
import {
  createTestApp,
  resetStore,
  patchTestSession,
  getTestSession,
  mockDb,
  FakeTestSessionRunner,
  TEST_USER_ID,
  TEST_PROJECT_ID,
  loseTestSessionEdit,
} from './helpers.js'

const MINUTE = 60_000

const ir = (trigger?: unknown) => ({
  metadata: {
    name: 'test',
    version: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  nodes: [
    {
      id: 'step-1',
      type: 'step',
      name: 'Hello',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { code: 'return 1;' },
    },
  ],
  edges: [],
  entryNodeId: 'step-1',
  ...(trigger !== undefined && { trigger }),
})

const scheduled = ir({
  inputs: [{ name: 'email', type: 'string' }],
  schedules: [
    { cron: '*/1 * * * *', params: { email: 'a@b.co' } },
    { cron: '0 9 * * *', timezone: 'Europe/Berlin', params: { email: 'b@b.co' } },
  ],
})

type Session = {
  id: string
  schedules: { running: boolean; upcoming: string[] } | null
  capabilities: { schedules: boolean }
}

function url(path: string) {
  return `${path}${path.includes('?') ? '&' : '?'}projectId=${TEST_PROJECT_ID}`
}

function send(app: ReturnType<typeof createTestApp>, method: string, path: string, body?: unknown) {
  return app.request(url(path), {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })
}

async function startSession(app: ReturnType<typeof createTestApp>, doc: unknown) {
  await mockDb.createWorkflow({
    id: 'wf-1',
    projectId: TEST_PROJECT_ID,
    createdBy: TEST_USER_ID,
    name: 'Test',
  })
  const saved = await send(app, 'POST', '/api/workflows/wf-1/versions', { ir: doc })
  if (saved.status !== 201) throw new Error(await saved.text())
  const res = await send(app, 'POST', '/api/workflows/wf-1/test-sessions')
  if (res.status !== 201) throw new Error(await res.text())
  return ((await res.json()) as { session: Session }).session
}

describe('test session schedules', () => {
  let runner: FakeTestSessionRunner
  let app: ReturnType<typeof createTestApp>

  beforeEach(() => {
    resetStore()
    runner = new FakeTestSessionRunner()
    app = createTestApp({ testSessionRunner: runner })
  })

  it('records the trigger’s schedules, without params, and starts with them off', async () => {
    const session = await startSession(app, scheduled)
    expect(session.schedules).toEqual({ running: false, upcoming: [] })
    expect(session.capabilities.schedules).toBe(true)
    expect(JSON.parse(getTestSession(session.id)!.schedules!)).toEqual([
      { cron: '*/1 * * * *', timezone: 'UTC' },
      { cron: '0 9 * * *', timezone: 'Europe/Berlin' },
    ])
  })

  it('builds the session’s code with the schedule table, params included', async () => {
    await startSession(app, scheduled)
    const sources = runner.bundles
      .at(-1)!
      .files.map((file) => file.source)
      .join('\n')
    expect(sources).toContain('AWAITSTEP_SCHEDULES')
    expect(sources).toContain('a@b.co')
  })

  it('Start schedule hands the runner each fire up to the session’s end, and reports the next ten', async () => {
    const session = await startSession(app, scheduled)
    const before = Date.now()
    const res = await send(app, 'POST', `/api/test-sessions/${session.id}/schedules`)
    expect(res.status).toBe(200)
    const { session: started } = (await res.json()) as { session: Session }

    const fires = runner.scheduleFires.get(session.id)!
    expect(fires[0]).toEqual({
      at: (Math.floor(before / MINUTE) + 1) * MINUTE,
      cron: '*/1 * * * *',
      timezone: 'UTC',
    })
    // Never past the session's longest life (30 minutes by default).
    expect(fires.at(-1)!.at).toBeLessThanOrEqual(before + 30 * MINUTE + MINUTE)
    expect(getTestSession(session.id)!.schedulesUntil).toBe(fires.at(-1)!.at)
    expect(fires.every((fire, i) => i === 0 || fire.at >= fires[i - 1]!.at)).toBe(true)
    expect(started.schedules).toEqual({
      running: true,
      upcoming: fires.slice(0, 10).map((fire) => new Date(fire.at).toISOString()),
    })
  })

  it('Stop schedule ends the fires and keeps the session up; stopping twice is fine', async () => {
    const session = await startSession(app, scheduled)
    await send(app, 'POST', `/api/test-sessions/${session.id}/schedules`)
    for (let i = 0; i < 2; i++) {
      const res = await send(app, 'DELETE', `/api/test-sessions/${session.id}/schedules`)
      expect(res.status).toBe(200)
      const { session: stopped } = (await res.json()) as { session: Session }
      expect(stopped.schedules).toEqual({ running: false, upcoming: [] })
    }
    expect(runner.scheduleFires.has(session.id)).toBe(false)
    expect(getTestSession(session.id)!.status).toBe('running')
  })

  it('reads as stopped once its last fire has passed', async () => {
    const session = await startSession(app, scheduled)
    patchTestSession(session.id, { schedulesUntil: Date.now() - MINUTE })
    const res = await send(app, 'GET', '/api/workflows/wf-1/test-sessions')
    const { session: read } = (await res.json()) as { session: Session }
    expect(read.schedules).toEqual({ running: false, upcoming: [] })
  })

  it('answers 409 for a session whose code has no schedules, and says null for them', async () => {
    const session = await startSession(app, ir())
    expect(session.schedules).toBeNull()
    const res = await send(app, 'POST', `/api/test-sessions/${session.id}/schedules`)
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toMatch(/no schedules/)
    expect(runner.scheduleFires.size).toBe(0)
  })

  it('fires what the session was built with, never what the request says', async () => {
    const session = await startSession(app, scheduled)
    const res = await send(app, 'POST', `/api/test-sessions/${session.id}/schedules`, {
      schedules: [{ cron: '* * * * *', timezone: 'Asia/Tokyo' }],
    })
    expect(res.status).toBe(200)
    expect(
      runner.scheduleFires.get(session.id)!.some((fire) => fire.timezone === 'Asia/Tokyo'),
    ).toBe(false)
  })

  it.each(['someone else’s', 'stopped'])(
    'answers without firing for a session %s',
    async (which) => {
      const session = await startSession(app, scheduled)
      if (which === 'stopped') await send(app, 'DELETE', `/api/test-sessions/${session.id}`)
      else patchTestSession(session.id, { userId: 'someone-else' })
      for (const method of ['POST', 'DELETE']) {
        const res = await send(app, method, `/api/test-sessions/${session.id}/schedules`)
        expect([404, 410]).toContain(res.status)
      }
      expect(runner.scheduleFires.size).toBe(0)
    },
  )

  it('refuses an owner who can no longer edit there', async () => {
    const session = await startSession(app, scheduled)
    loseTestSessionEdit(TEST_USER_ID)
    const res = await send(app, 'POST', `/api/test-sessions/${session.id}/schedules`)
    expect(res.status).toBe(404)
    expect(runner.scheduleFires.size).toBe(0)
  })

  it('answers 501 where the runner can’t run schedules', async () => {
    const session = await startSession(app, scheduled)
    const plain = Object.assign(runner, { startSchedules: undefined, stopSchedules: undefined })
    app = createTestApp({ testSessionRunner: plain })
    const res = await send(app, 'POST', `/api/test-sessions/${session.id}/schedules`)
    expect(res.status).toBe(501)
  })

  it('stops the whole session when it ended while its fires were being set', async () => {
    const session = await startSession(app, scheduled)
    runner.startSchedules = async (handle, fires) => {
      runner.scheduleFires.set(handle.sessionId, fires)
      patchTestSession(session.id, { status: 'stopped' })
    }
    const res = await send(app, 'POST', `/api/test-sessions/${session.id}/schedules`)
    expect(res.status).toBe(410)
    expect(runner.stopped).toContain(session.id)
  })

  it('records nothing when the runner fails to start the fires', async () => {
    const session = await startSession(app, scheduled)
    runner.failSchedules = new Error('container gone')
    const res = await send(app, 'POST', `/api/test-sessions/${session.id}/schedules`)
    expect(res.status).toBe(502)
    expect(getTestSession(session.id)!.schedulesUntil).toBeNull()
  })
})
