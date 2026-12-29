import { describe, it, expect, beforeEach } from 'vitest'
import { presetPermissions } from '@awaitstep/ir'
import {
  createTestApp,
  resetStore,
  patchTestSession,
  getTestSession,
  mockDb,
  FakeTestSessionRunner,
  TEST_USER_ID,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_WORKSPACE_ID,
} from './helpers.js'
import { reapTestSessions, resolveTestSession } from '../lib/test-sessions.js'
import { resolveTestSessionLimits, testSessionCutoffs } from '../lib/test-session-policy.js'
import { hashApiKey } from '../lib/api-key-hash.js'
import { BundleEscapeError } from '@awaitstep/provider-cloudflare'
import { TestSessionRefusal } from '@awaitstep/codegen'

const validIR = {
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
}

function url(path: string) {
  return `${path}${path.includes('?') ? '&' : '?'}projectId=${TEST_PROJECT_ID}`
}

async function seedWorkflow(app: ReturnType<typeof createTestApp>) {
  await mockDb.createWorkflow({
    id: 'wf-1',
    projectId: TEST_PROJECT_ID,
    createdBy: TEST_USER_ID,
    name: 'Test',
  })
  const res = await app.request(url('/api/workflows/wf-1/versions'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ir: validIR }),
  })
  expect(res.status).toBe(201)
}

function start(app: ReturnType<typeof createTestApp>) {
  return app.request(url('/api/workflows/wf-1/test-sessions'), { method: 'POST' })
}

describe('test session routes', () => {
  let runner: FakeTestSessionRunner
  let app: ReturnType<typeof createTestApp>

  beforeEach(async () => {
    resetStore()
    runner = new FakeTestSessionRunner()
    app = createTestApp({ testSessionRunner: runner })
    await seedWorkflow(app)
  })

  describe('POST /workflows/:id/test-sessions', () => {
    it('starts a session and reports it without anything internal', async () => {
      const res = await start(app)
      expect(res.status).toBe(201)
      const body = (await res.json()) as {
        session: Record<string, unknown>
        reused: boolean
      }

      expect(body.reused).toBe(false)
      expect(body.session).toMatchObject({ workflowId: 'wf-1', runtime: 'node', status: 'running' })
      // The container and process are ours to act on, not a client's to see.
      expect(body.session).not.toHaveProperty('containerId')
      expect(body.session).not.toHaveProperty('processId')
      expect(runner.started).toHaveLength(1)
    })

    it('records the project files the session was built from and returns them', async () => {
      await mockDb.upsertWorkflowFiles([
        { id: 'f-1', workflowId: 'wf-1', path: 'lib/a.ts', source: 'a', hash: 'hash-a', size: 1 },
        { id: 'f-2', workflowId: 'wf-1', path: 'lib/b.ts', source: 'b', hash: 'hash-b', size: 1 },
      ])

      const res = await start(app)
      const { session } = (await res.json()) as { session: { id: string; files: unknown } }

      expect(session.files).toEqual({
        'lib/a.ts': 'hash-a',
        'lib/b.ts': 'hash-b',
        'handlers/fetch.ts': expect.any(String),
      })
      const stored = await mockDb.getLiveTestSessionForWorkflow('wf-1', TEST_USER_ID, {
        ...testSessionCutoffs(LIMITS),
      })
      // The graph the session was built from is stored beside the files and
      // reported apart from them, so a later save can be told from it.
      expect(JSON.parse(stored!.files!)).toEqual({
        'lib/a.ts': 'hash-a',
        'lib/b.ts': 'hash-b',
        'handlers/fetch.ts': expect.any(String),
        '#graph': (session as { graphHash?: string }).graphHash,
      })
      expect((session as { graphHash?: string }).graphHash).toEqual(expect.any(String))

      const again = await app.request(url('/api/workflows/wf-1/test-sessions'))
      const body = (await again.json()) as { session: { files: unknown } }
      expect(body.session.files).toEqual({
        'lib/a.ts': 'hash-a',
        'lib/b.ts': 'hash-b',
        'handlers/fetch.ts': expect.any(String),
      })
    })

    it.each([
      ['its runner then fails on the container that went with it', true],
      ['its worker comes up all the same', false],
    ])('answers a start stopped while it was starting with the stop, when %s', async (_, fails) => {
      // Told "the sandbox is not running" (502), a user who pressed Stop
      // reads their own stop as the runner breaking.
      const begin = runner.start.bind(runner)
      runner.start = async (bundle, target) => {
        await mockDb.markTestSessionStopped(target.sessionId, 'stopped', {
          error: 'Stopped: you started another test session',
        })
        if (fails) throw new Error('Sandbox container is not running')
        return begin(bundle, target)
      }
      const res = await start(app)

      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'Stopped: you started another test session' })
      // The container is disposed either way; the record keeps the stop.
      expect(runner.stopped).toHaveLength(1)
      expect(getTestSession(runner.stopped[0]!)).toMatchObject({
        status: 'stopped',
        error: 'Stopped: you started another test session',
      })
    })

    it('says a runner that could not start failed, while nothing else ended the session', async () => {
      runner.failStart = 'Dependency install failed: boom'
      const res = await start(app)
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ error: 'Dependency install failed: boom' })
    })

    it('records a stop before it ends a worker still starting, so the start answers with that stop', async () => {
      let id = ''
      let fail = (_: Error) => {}
      let begun = () => {}
      const isBegun = new Promise<void>((resolve) => (begun = resolve))
      runner.start = (_bundle, target) => {
        id = target.sessionId
        begun()
        return new Promise((_, reject) => (fail = reject))
      }
      // Ending the worker fails the start at once; the stop returns only later.
      runner.stop = async () => {
        fail(new Error('wrangler dev exited'))
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      const starting = start(app)
      await isBegun
      await app.request(url(`/api/test-sessions/${id}`), { method: 'DELETE' })

      expect((await starting).status).toBe(409)
      expect(getTestSession(id)).toMatchObject({ status: 'stopped' })
    })

    it('starts afresh, and stops the old one, when the session it would reuse has lost its worker', async () => {
      // A container the platform stopped leaves its record live. Handing that
      // back gave the user a session nothing answered for.
      const first = (await (await start(app)).json()) as { session: { id: string } }
      const asked: string[] = []
      runner.isLive = async (handle) => {
        asked.push(handle.sessionId)
        return false
      }
      const second = await start(app)

      expect(second.status).toBe(201)
      const body = (await second.json()) as { session: { id: string }; reused: boolean }
      expect(body.reused).toBe(false)
      expect(body.session.id).not.toBe(first.session.id)
      expect(asked).toEqual([first.session.id])
      expect(runner.stopped).toEqual([first.session.id])
      expect(getTestSession(first.session.id)).toMatchObject({
        status: 'stopped',
        error: 'Test session has stopped',
      })
    })

    it('reuses the session a user already has instead of refusing', async () => {
      const first = (await (await start(app)).json()) as { session: { id: string } }
      const second = await start(app)

      expect(second.status).toBe(200)
      const body = (await second.json()) as { session: { id: string }; reused: boolean }
      expect(body.reused).toBe(true)
      expect(body.session.id).toBe(first.session.id)
      // The cap would otherwise turn a second click into an error about the
      // session the user is asking for.
      expect(runner.started).toHaveLength(1)
    })

    async function secondWorkflow() {
      await mockDb.createWorkflow({
        id: 'wf-2',
        projectId: TEST_PROJECT_ID,
        createdBy: TEST_USER_ID,
        name: 'Other',
      })
      const version = await mockDb.createVersion({
        id: 'v-2',
        workflowId: 'wf-2',
        ir: JSON.stringify(validIR),
      })
      await mockDb.updateWorkflow('wf-2', { currentVersionId: version.id })
    }

    it('refuses a second workflow while one session is running, unless asked to stop it', async () => {
      const first = (await (await start(app)).json()) as { session: { id: string } }
      await secondWorkflow()

      // An access key acts as its maker: it must not end their open session unasked.
      const refused = await app.request(url('/api/workflows/wf-2/test-sessions'), {
        method: 'POST',
      })
      expect(refused.status).toBe(409)
      expect((await refused.json()) as { error: string }).toMatchObject({
        error: expect.stringContaining('Stop it'),
      })
      expect(runner.stopped).toEqual([])

      const res = await app.request(url('/api/workflows/wf-2/test-sessions?stopOthers=true'), {
        method: 'POST',
      })
      expect(res.status).toBe(201)
      expect(runner.stopped).toContain(first.session.id)
      expect(getTestSession(first.session.id)).toMatchObject({
        status: 'stopped',
        error: 'Stopped: you started another test session',
      })
    })

    it('stops only what is in the way: the least recently used past the cap, and only the user’s own', async () => {
      const two = createTestApp({
        testSessionRunner: runner,
        testSessionLimits: { maxConcurrentPerUser: 2 },
      })
      const theirs = await mockDb.reserveTestSession(
        {
          id: 'theirs',
          workflowId: 'wf-1',
          userId: 'someone-else',
          runtime: 'node',
          containerId: 'fake-theirs',
        },
        {
          cutoffs: testSessionCutoffs(LIMITS),
          projectId: TEST_PROJECT_ID,
          maxConcurrentPerUser: 5,
          maxConcurrentTotal: 50,
          maxPerWindowPerProject: 100,
          quotaWindowStart: new Date(0).toISOString(),
        },
      )
      const first = (await (await start(two)).json()) as { session: { id: string } }
      await secondWorkflow()
      const second = (await (
        await two.request(url('/api/workflows/wf-2/test-sessions?stopOthers=true'), {
          method: 'POST',
        })
      ).json()) as { session: { id: string } }
      // Both fit under a cap of two: nothing stopped.
      expect(runner.stopped).toEqual([])

      // wf-1's session was used last, so a third start stops wf-2's.
      patchTestSession(first.session.id, { lastUsedAt: new Date(Date.now() + 1_000).toISOString() })
      await mockDb.createWorkflow({
        id: 'wf-3',
        projectId: TEST_PROJECT_ID,
        createdBy: TEST_USER_ID,
        name: 'Third',
      })
      const v3 = await mockDb.createVersion({
        id: 'v-3',
        workflowId: 'wf-3',
        ir: JSON.stringify(validIR),
      })
      await mockDb.updateWorkflow('wf-3', { currentVersionId: v3.id })
      const third = await two.request(url('/api/workflows/wf-3/test-sessions?stopOthers=true'), {
        method: 'POST',
      })

      expect(third.status).toBe(201)
      expect(runner.stopped).toEqual([second.session.id])
      expect(getTestSession(first.session.id)?.status).toBe('running')
      expect(getTestSession(theirs!.id)?.status).toBe('starting')
    })

    it('hands back the session it would reuse, stopping nothing, when asked to stop others', async () => {
      const first = (await (await start(app)).json()) as { session: { id: string } }
      const res = await app.request(url('/api/workflows/wf-1/test-sessions?stopOthers=true'), {
        method: 'POST',
      })
      expect(res.status).toBe(200)
      expect(((await res.json()) as { session: { id: string } }).session.id).toBe(first.session.id)
      expect(runner.stopped).toEqual([])
    })

    it('treats stopOthers=false as not asking', async () => {
      await start(app)
      await secondWorkflow()
      const res = await app.request(url('/api/workflows/wf-2/test-sessions?stopOthers=false'), {
        method: 'POST',
      })
      expect(res.status).toBe(409)
      expect(runner.stopped).toEqual([])
    })

    it.each([
      ['the project’s quota', { maxPerWindowPerProject: 1 }, 429],
      ['the instance’s capacity', { maxConcurrentTotal: 1 }, 429],
    ])(
      'keeps the session it would stop when %s refuses the start anyway',
      async (_, caps, status) => {
        const capped = createTestApp({
          testSessionRunner: runner,
          testSessionLimits: caps,
        })
        const first = (await (await start(capped)).json()) as { session: { id: string } }
        await secondWorkflow()
        if ('maxConcurrentTotal' in caps) {
          await mockDb.reserveTestSession(
            {
              id: 'theirs',
              workflowId: 'wf-1',
              userId: 'someone-else',
              runtime: 'node',
              containerId: 'fake-theirs',
            },
            {
              cutoffs: testSessionCutoffs(LIMITS),
              projectId: 'elsewhere',
              maxConcurrentPerUser: 5,
              maxConcurrentTotal: 50,
              maxPerWindowPerProject: 100,
              quotaWindowStart: new Date(0).toISOString(),
            },
          )
        }

        const res = await capped.request(url('/api/workflows/wf-2/test-sessions?stopOthers=true'), {
          method: 'POST',
        })
        expect(res.status).toBe(status)
        expect(runner.stopped).toEqual([])
        expect(getTestSession(first.session.id)?.status).toBe('running')
      },
    )

    it('refuses a stopOthers that is not true or false', async () => {
      const res = await app.request(url('/api/workflows/wf-1/test-sessions?stopOthers=yes'), {
        method: 'POST',
      })
      expect(res.status).toBe(422)
      expect(runner.started).toHaveLength(0)
    })

    it('reports that sessions are disabled when the caps are zeroed', async () => {
      const disabled = createTestApp({
        testSessionRunner: runner,
        testSessionLimits: { maxConcurrentPerUser: 0, maxPerWindowPerProject: 0 },
      })
      const res = await disabled.request(url('/api/workflows/wf-1/test-sessions'), {
        method: 'POST',
      })
      expect(res.status).toBe(503)
      expect((await res.json()) as { error: string }).toMatchObject({
        error: expect.stringContaining('disabled'),
      })
    })

    it('holds a runner to the cap on everyone’s sessions only when its sessions share a pool', async () => {
      const one = createTestApp({
        testSessionRunner: runner,
        testSessionLimits: { maxConcurrentTotal: 1 },
      })
      await mockDb.reserveTestSession(
        {
          id: 'theirs',
          workflowId: 'wf-1',
          userId: 'someone-else',
          runtime: 'node',
          containerId: 'fake-theirs',
        },
        {
          cutoffs: testSessionCutoffs(LIMITS),
          projectId: TEST_PROJECT_ID,
          maxConcurrentPerUser: 5,
          maxConcurrentTotal: 10,
          maxPerWindowPerProject: 50,
          quotaWindowStart: '2000-01-01T00:00:00.000Z',
        },
      )
      const post = (app: typeof one) =>
        app.request(url('/api/workflows/wf-1/test-sessions'), { method: 'POST' })

      // Zero stops every start, whatever the runner.
      const off = createTestApp({
        testSessionRunner: runner,
        testSessionLimits: { maxConcurrentTotal: 0 },
      })
      runner.pooled = false
      expect((await post(off)).status).toBe(503)
      runner.pooled = undefined

      // Containers: the one there is, is taken.
      expect((await post(one)).status).toBe(429)
      // No container is held by a session of this runner.
      runner.pooled = false
      expect((await post(one)).status).toBe(201)
    })

    it('says so when this deployment cannot run sessions at all', async () => {
      const without = createTestApp()
      const res = await without.request(url('/api/workflows/wf-1/test-sessions'), {
        method: 'POST',
      })
      expect(res.status).toBe(501)
    })

    it('answers a start the runner had no room for as capacity, with when to retry', async () => {
      // 429 and not a server failure: the dashboard shows a 4xx's own reason.
      runner.failStart = new TestSessionRefusal('No container could be started.', 429, {
        retryAfterSeconds: 30,
      })
      const res = await start(app)

      expect(res.status).toBe(429)
      expect(res.headers.get('Retry-After')).toBe('30')
      expect(await res.json()).toEqual({ error: 'No container could be started.' })
      // Nothing started, so nothing is left: no place held, and no failed
      // session counted toward the project's quota.
      expect(runner.stopped).toHaveLength(1)
      const usage = await mockDb.getTestSessionUsage(
        TEST_PROJECT_ID,
        '',
        '2000-01-01T00:00:00.000Z',
      )
      expect(usage).toMatchObject({ activeEverywhere: 0, createdInWindow: 0 })
    })

    it('disposes the worker and records the failure when a start fails', async () => {
      runner.failStart = 'wrangler dev exited with code 1: bad binding'
      const res = await start(app)

      expect(res.status).toBe(502)
      expect((await res.json()) as { error: string }).toMatchObject({
        error: expect.stringContaining('bad binding'),
      })
      // The row exists from before the container did, so both get cleaned up.
      expect(runner.stopped).toHaveLength(1)
      const stored = [...(await mockDb.listExpiredTestSessions(FUTURE, 10))]
      expect(stored).toHaveLength(0)
    })

    it('answers a workflow whose imports leave the project as the caller’s mistake', async () => {
      // The containment check refusing the bundle came back as a 502, which
      // blamed the server for the workflow's own import.
      runner.failStart = new BundleEscapeError(['"../host-secret.json"'])
      const res = await start(app)

      expect(res.status).toBe(422)
      expect(((await res.json()) as { error: string }).error).toContain('host-secret')
    })

    it('answers a start the runner turned away with the runner’s own status and words', async () => {
      runner.failStart = new TestSessionRefusal('Ada is testing this workflow', 409)
      const res = await start(app)

      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'Ada is testing this workflow' })
      // Turned away is still a start that did not happen: nothing is left live.
      expect(runner.stopped).toHaveLength(1)
      expect(await mockDb.listExpiredTestSessions(FUTURE, 10)).toHaveLength(0)
    })

    it('tells the runner whose session it starts', async () => {
      await start(app)

      expect(runner.targets[0]).toMatchObject({
        organizationId: TEST_ORG_ID,
        projectId: TEST_PROJECT_ID,
        userId: TEST_USER_ID,
        workflowId: 'wf-1',
      })
    })

    it('runs a session whose runner has no process or port', async () => {
      runner.startResult = () => ({})
      const res = await start(app)

      expect(res.status).toBe(201)
      expect(((await res.json()) as { session: { status: string } }).session.status).toBe('running')
    })

    it('prepares the workflow for the provider the runner runs', async () => {
      // The workflow is written for cloudflare; a runner of another provider's
      // deployments is checked the way a deploy to that provider would be.
      runner.provider = 'not-a-provider'
      const res = await start(app)

      expect(res.status).toBe(400)
      expect(((await res.json()) as { error: string }).error).toContain('not-a-provider')
      expect(runner.started).toHaveLength(0)
    })

    it('refuses a workflow with no version', async () => {
      await mockDb.createWorkflow({
        id: 'wf-empty',
        projectId: TEST_PROJECT_ID,
        createdBy: TEST_USER_ID,
        name: 'Empty',
      })
      const res = await app.request(url('/api/workflows/wf-empty/test-sessions'), {
        method: 'POST',
      })
      expect(res.status).toBe(400)
    })
  })

  describe('the session routes exist at exactly one path', () => {
    it('does not answer under /workflows, where the scope guards do not reach', async () => {
      const { session } = (await (await start(app)).json()) as { session: { id: string } }

      // Mounting one router at both prefixes also exposed every session
      // route here — a path requireScope('write') never named, so a
      // read-only key could trigger and stop sessions through it.
      const res = await app.request(url(`/api/workflows/test-sessions/${session.id}/trigger`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      expect(res.status).toBe(404)
      expect(runner.triggers).toHaveLength(0)
    })
  })

  describe('reuse', () => {
    it('hands back a session that is still starting rather than building again', async () => {
      // A second click during a start would otherwise compile the bundle
      // again and then collide with its own reservation.
      const slow = new FakeTestSessionRunner()
      let release: () => void = () => {}
      slow.start = async (_bundle, target) => {
        slow.started.push(target.sessionId)
        await new Promise<void>((resolve) => {
          release = resolve
        })
        return { processId: 'pid', port: 8800 }
      }
      const slowApp = createTestApp({ testSessionRunner: slow })
      const first = start(slowApp)
      await new Promise((resolve) => setTimeout(resolve, 5))

      const second = await start(slowApp)
      expect(second.status).toBe(200)
      expect(((await second.json()) as { reused: boolean }).reused).toBe(true)
      expect(slow.started).toHaveLength(1)

      release()
      await first
    })

    it('starts again after a save onto the same, undeployed version', async () => {
      const first = (await (await start(app)).json()) as {
        session: { id: string; versionId: string; graphHash: string }
      }
      const savedGraph = async () =>
        (
          (await (await app.request(url('/api/workflows/wf-1/full'))).json()) as {
            graphHash: string
          }
        ).graphHash
      // What the editor compares: the session's graph is the saved one's.
      expect(first.session.graphHash).toBe(await savedGraph())

      // An undeployed version is overwritten in place: same id, new code.
      const changed = structuredClone(validIR)
      changed.nodes[0]!.data = { code: 'return 2;' }
      const save = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: changed }),
      })
      expect(save.status).toBe(200)

      const res = await start(app)
      expect(res.status).toBe(201)
      // The save is what the old session is behind by, though the id stayed.
      expect(await savedGraph()).not.toBe(first.session.graphHash)
      const body = (await res.json()) as {
        session: { id: string; versionId: string; graphHash: string }
        reused: boolean
      }
      expect(body.reused).toBe(false)
      expect(body.session.graphHash).toBe(await savedGraph())
      expect(body.session.versionId).toBe(first.session.versionId)
      expect(body.session.id).not.toBe(first.session.id)
      expect(runner.stopped).toContain(first.session.id)
    })

    it.each([
      ['runs only its own code', false, { steps: ['Bill it'], count: 1 }],
      ['runs what it calls', undefined, null],
    ])(
      'says which steps’ calls are left out when the runner %s',
      async (_, runsCalls, expected) => {
        const calling = structuredClone(validIR)
        calling.nodes[0] = {
          ...calling.nodes[0]!,
          type: 'sub_workflow',
          name: 'Bill it',
          data: {
            target: 'cloudflare',
            params: {
              cf: { scriptName: 'billing', workflowName: 'billing', className: 'Billing' },
            },
          },
        } as never
        const saved = await app.request(url('/api/workflows/wf-1/versions'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ir: calling }),
        })
        expect(saved.status).toBeLessThan(300)
        runner.runsCalls = runsCalls
        const { session } = (await (await start(app)).json()) as {
          session: { callsNotRun: unknown }
        }
        expect(session.callsNotRun).toEqual(expected)
      },
    )

    it('refuses a function whose step still calls `step`, naming the step', async () => {
      // Stored before functions lost `step`: a save refuses it now, a stored one is met here.
      const legacy = structuredClone(validIR) as typeof validIR & { kind: string }
      legacy.kind = 'script'
      legacy.nodes[0]!.data = {
        code: 'export default async function Hello({ env, event, inputs, step, ctx }) {\n  return step.do("x", async () => 1);\n}\n',
      }
      await mockDb.createWorkflow({
        id: 'fn-1',
        projectId: TEST_PROJECT_ID,
        createdBy: TEST_USER_ID,
        name: 'Legacy',
        kind: 'script',
      } as Parameters<typeof mockDb.createWorkflow>[0])
      const version = await mockDb.createVersion({
        id: 'v-fn-1',
        workflowId: 'fn-1',
        ir: JSON.stringify(legacy),
      })
      await mockDb.updateWorkflow('fn-1', { currentVersionId: version.id })

      const res = await app.request(url('/api/workflows/fn-1/test-sessions'), { method: 'POST' })
      expect(res.status).toBe(400)
      expect(((await res.json()) as { error: string }).error).toContain(
        '`step.do` can’t be called from a step',
      )
    })

    it('starts again after a project file changes', async () => {
      const first = (await (await start(app)).json()) as { session: { id: string } }

      const write = await app.request(url('/api/workflows/wf-1/files/lib/format.ts'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' },
        body: JSON.stringify({ source: 'export const format = (n: number) => `${n}`\n' }),
      })
      expect(write.status).toBe(201)

      const res = await start(app)
      const body = (await res.json()) as { session: { id: string }; reused: boolean }
      expect(body.reused).toBe(false)
      expect(body.session.id).not.toBe(first.session.id)
      expect(runner.stopped).toContain(first.session.id)
    })

    it('leaves the old session to a runner that replaces it at start', async () => {
      runner.replaces = true
      const first = (await (await start(app)).json()) as { session: { id: string } }
      const write = await app.request(url('/api/workflows/wf-1/files/lib/format.ts'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' },
        body: JSON.stringify({ source: 'export const format = (n: number) => `${n}`\n' }),
      })
      expect(write.status).toBe(201)

      const body = (await (await start(app)).json()) as { session: { id: string } }
      expect(body.session.id).not.toBe(first.session.id)
      // Recorded as stopped, and the runner was not asked to stop it.
      expect(runner.stopped).not.toContain(first.session.id)
      const old = await app.request(url(`/api/test-sessions/${first.session.id}/trigger`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: {} }),
      })
      expect(old.status).toBe(410)
      expect(runner.triggers).toHaveLength(0)
    })

    it('starts again after a workflow variable changes', async () => {
      const first = (await (await start(app)).json()) as { session: { id: string } }

      const patch = await app.request(url('/api/workflows/wf-1'), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ envVars: [{ name: 'REGION', value: 'eu-west-1' }] }),
      })
      expect(patch.status).toBe(200)

      const body = (await (await start(app)).json()) as {
        session: { id: string }
        reused: boolean
      }
      expect(body.reused).toBe(false)
      expect(body.session.id).not.toBe(first.session.id)
    })

    it('neither stops nor hands back a different session another start created meanwhile', async () => {
      // Two starts interleave with a save: which one read the newer code is
      // not known, so this one stops nothing and passes nothing off as current.
      const first = (await (await start(app)).json()) as { session: { id: string } }
      patchTestSession(first.session.id, {
        sourceHash: 'built-from-a-later-read',
        createdAt: new Date(Date.now() + 60_000).toISOString(),
      })

      const res = await start(app)
      expect(res.status).toBe(409)
      expect(((await res.json()) as { error: string }).error).toMatch(/Start it again/)
      expect(runner.stopped).not.toContain(first.session.id)
      expect(runner.started).toHaveLength(1)
    })

    it('keeps what the session was built from to itself', async () => {
      const body = (await (await start(app)).json()) as { session: Record<string, unknown> }
      // A hash of the code, variables (secret values too) and dependencies.
      expect(body.session).not.toHaveProperty('sourceHash')
    })

    it('replaces a session running an older version', async () => {
      const { session } = (await (await start(app)).json()) as { session: { id: string } }

      // Saving a fix and pressing Run must not hand back the old code.
      const next = await mockDb.createVersion({
        id: 'v-next',
        workflowId: 'wf-1',
        ir: JSON.stringify(validIR),
      })
      await mockDb.updateWorkflow('wf-1', { currentVersionId: next.id })

      const res = await start(app)
      expect(res.status).toBe(201)
      const body = (await res.json()) as { session: { id: string }; reused: boolean }
      expect(body.reused).toBe(false)
      expect(body.session.id).not.toBe(session.id)
      expect(runner.stopped).toContain(session.id)
    })

    it('keeps the reused session alive', async () => {
      const { session } = (await (await start(app)).json()) as {
        session: { id: string; lastUsedAt: string }
      }
      await new Promise((resolve) => setTimeout(resolve, 5))

      const reused = (await (await start(app)).json()) as { session: { lastUsedAt: string } }
      // Otherwise the session handed back can expire a moment later.
      expect(reused.session.lastUsedAt >= session.lastUsedAt).toBe(true)
    })
  })

  describe('GET /workflows/:id/test-sessions', () => {
    it('reports the live session, or nothing', async () => {
      const empty = await app.request(url('/api/workflows/wf-1/test-sessions'))
      expect((await empty.json()) as { session: null }).toEqual({ session: null })

      await start(app)
      const found = await app.request(url('/api/workflows/wf-1/test-sessions'))
      expect((await found.json()) as { session: { status: string } }).toMatchObject({
        session: { status: 'running' },
      })
    })
  })

  describe('a workspace key', () => {
    const OTHER_KEY = 'ask_test-sessions-other-ws'
    const OWN_KEY = 'ask_test-sessions-own-ws'
    const asKey = (key: string, init?: RequestInit): RequestInit => ({
      ...init,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    })
    async function pinnedKey(id: string, secret: string, workspaceId: string) {
      await mockDb.createApiKey({
        id,
        level: 'workspace',
        organizationId: TEST_ORG_ID,
        projectId: TEST_PROJECT_ID,
        workspaceIds: [workspaceId],
        createdBy: TEST_USER_ID,
        name: id,
        keyHash: await hashApiKey(secret),
        keyPrefix: secret.slice(0, 8),
        scopes: '["read","deploy"]',
        permissions: JSON.stringify(presetPermissions('workspace', 'full')),
      })
    }

    it('cannot stop its maker’s other sessions, which may sit beyond its scope', async () => {
      const { session } = (await (await start(app)).json()) as { session: { id: string } }
      await pinnedKey('key-own', OWN_KEY, TEST_WORKSPACE_ID)
      await mockDb.createWorkflow({
        id: 'wf-2',
        projectId: TEST_PROJECT_ID,
        createdBy: TEST_USER_ID,
        name: 'Other',
      })

      const res = await app.request(
        url('/api/workflows/wf-2/test-sessions?stopOthers=true'),
        asKey(OWN_KEY, { method: 'POST' }),
      )
      expect(res.status).toBe(403)
      expect(runner.stopped).toEqual([])
      expect(getTestSession(session.id)?.status).toBe('running')
    })

    it('cannot trigger, stream or stop a session in another workspace', async () => {
      // The session routes resolve by session id, so the pin has to be in
      // that read too: wf-1 sits in the default workspace, the key elsewhere.
      const { session } = (await (await start(app)).json()) as { session: { id: string } }
      await mockDb.createWorkspace(
        { id: 'ws-other', projectId: TEST_PROJECT_ID, name: 'Other', slug: 'other' },
        [],
      )
      await pinnedKey('key-other', OTHER_KEY, 'ws-other')
      await pinnedKey('key-own', OWN_KEY, TEST_WORKSPACE_ID)

      const trigger = await app.request(
        `/api/test-sessions/${session.id}/trigger`,
        asKey(OTHER_KEY, { method: 'POST', body: '{}' }),
      )
      expect(trigger.status).toBe(404)
      const stream = await app.request(`/api/test-sessions/${session.id}/stream`, asKey(OTHER_KEY))
      expect(stream.status).toBe(404)
      const stop = await app.request(
        `/api/test-sessions/${session.id}`,
        asKey(OTHER_KEY, { method: 'DELETE' }),
      )
      expect(stop.status).toBe(404)
      expect(runner.triggers).toHaveLength(0)
      expect(runner.stopped).toHaveLength(0)

      // Pinned to the session's own workspace, the same calls go through.
      const own = await app.request(
        `/api/test-sessions/${session.id}/trigger`,
        asKey(OWN_KEY, { method: 'POST', body: '{}' }),
      )
      expect(own.status).toBe(200)
      expect(runner.triggers).toHaveLength(1)
      const stopped = await app.request(
        `/api/test-sessions/${session.id}`,
        asKey(OWN_KEY, { method: 'DELETE' }),
      )
      expect(stopped.status).toBe(200)
      expect(runner.stopped).toEqual([session.id])
    })
  })

  describe('POST /test-sessions/:id/trigger', () => {
    it('proxies the payload into the session', async () => {
      const { session } = (await (await start(app)).json()) as { session: { id: string } }

      const res = await app.request(url(`/api/test-sessions/${session.id}/trigger`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: { email: 'a@b.c' } }),
      })

      expect(res.status).toBe(200)
      expect((await res.json()) as { body: unknown }).toMatchObject({
        status: 200,
        body: { instanceId: 'inst-1' },
      })
      expect(runner.triggers).toEqual([{ sessionId: session.id, payload: { email: 'a@b.c' } }])
    })

    it('answers a trigger the runner turned away with its status and when to retry', async () => {
      const { session } = (await (await start(app)).json()) as { session: { id: string } }
      runner.failTrigger = new TestSessionRefusal('No test runs left today', 429, {
        retryAfterSeconds: 90,
      })
      const res = await app.request(url(`/api/test-sessions/${session.id}/trigger`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: {} }),
      })

      expect(res.status).toBe(429)
      expect(res.headers.get('Retry-After')).toBe('90')
      expect(await res.json()).toEqual({ error: 'No test runs left today' })
    })

    it('ends a session the runner says it no longer has, so the next start is a new one', async () => {
      const { session } = (await (await start(app)).json()) as { session: { id: string } }
      runner.failTrigger = new TestSessionRefusal('This test session has ended.', 410)
      const res = await app.request(url(`/api/test-sessions/${session.id}/trigger`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: {} }),
      })
      expect(res.status).toBe(410)

      runner.failTrigger = null
      const next = (await (await start(app)).json()) as {
        session: { id: string }
        reused: boolean
      }
      expect(next.reused).toBe(false)
      expect(next.session.id).not.toBe(session.id)
    })

    it('refuses a session that belongs to someone else', async () => {
      await mockDb.reserveTestSession(
        {
          id: 'theirs',
          workflowId: 'wf-1',
          userId: 'someone-else',
          runtime: 'node',
          containerId: 'fake-theirs',
        },
        {
          cutoffs: testSessionCutoffs(LIMITS),
          projectId: TEST_PROJECT_ID,
          maxConcurrentPerUser: 5,
          maxConcurrentTotal: 10,
          maxPerWindowPerProject: 50,
          quotaWindowStart: '2000-01-01T00:00:00.000Z',
        },
      )

      const res = await app.request(url('/api/test-sessions/theirs/trigger'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      // Indistinguishable from a session that does not exist.
      expect(res.status).toBe(404)
    })
  })

  describe('DELETE /test-sessions/:id', () => {
    it('stops the worker and the session', async () => {
      const { session } = (await (await start(app)).json()) as { session: { id: string } }

      const res = await app.request(url(`/api/test-sessions/${session.id}`), { method: 'DELETE' })
      expect(res.status).toBe(200)
      expect(runner.stopped).toContain(session.id)

      // Gone for every later request, not just this one.
      const after = await app.request(url(`/api/test-sessions/${session.id}/trigger`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      expect(after.status).toBe(410)
    })

    it('reports nothing to stop for a session that is not theirs', async () => {
      const res = await app.request(url('/api/test-sessions/missing'), { method: 'DELETE' })
      expect(res.status).toBe(404)
    })
  })

  describe('workflow deletion', () => {
    it('stops every member’s session, not just the caller’s', async () => {
      const { session } = (await (await start(app)).json()) as { session: { id: string } }
      // Someone else's session on the same workflow. Left running, it bills
      // on, answers 404 to its owner's DELETE, and holds their slot.
      await mockDb.reserveTestSession(
        {
          id: 'theirs',
          workflowId: 'wf-1',
          userId: 'someone-else',
          runtime: 'node',
          containerId: 'fake-theirs',
        },
        {
          cutoffs: testSessionCutoffs(LIMITS),
          projectId: TEST_PROJECT_ID,
          maxConcurrentPerUser: 5,
          maxConcurrentTotal: 10,
          maxPerWindowPerProject: 50,
          quotaWindowStart: '2000-01-01T00:00:00.000Z',
        },
      )

      const res = await app.request(url('/api/workflows/wf-1'), { method: 'DELETE' })
      expect(res.status).toBe(200)
      expect(runner.stopped).toContain(session.id)
      expect(runner.stopped).toContain('theirs')
    })
  })

  describe('an expired session', () => {
    it('is stopped on the next request rather than served', async () => {
      const { session } = (await (await start(app)).json()) as { session: { id: string } }

      // Zero-length windows: the limits a route would never resolve to, used
      // here to put the cut-offs behind a session started moments ago.
      const resolved = await resolveTestSession(
        { db: mockDb, runner, limits: EXPIRED_LIMITS },
        session.id,
        TEST_USER_ID,
        TEST_PROJECT_ID,
      )

      expect(resolved).toMatchObject({ ok: false, status: 410 })
      // The request is the earliest anything knows it expired, so it is also
      // where the worker gets stopped.
      expect(runner.stopped).toContain(session.id)
    })
  })

  describe('reapTestSessions', () => {
    it('stops everything past a cut-off and leaves the rest', async () => {
      const { session } = (await (await start(app)).json()) as { session: { id: string } }

      const stopped = await reapTestSessions({
        db: mockDb,
        runner,
        // Cut-offs in the future, so every running session is expired.
        limits: resolveTestSessionLimits({ idleMs: -1 }),
      })
      expect(stopped).toBe(0)

      const reaped = await reapTestSessions({ db: mockDb, runner, limits: EXPIRED_LIMITS })
      expect(reaped).toBe(1)
      expect(runner.stopped).toContain(session.id)
    })

    it('reaps only the named user when asked', async () => {
      await start(app)
      await mockDb.reserveTestSession(
        {
          id: 'theirs',
          workflowId: 'wf-1',
          userId: 'someone-else',
          runtime: 'node',
          containerId: 'fake-theirs',
        },
        {
          cutoffs: testSessionCutoffs(LIMITS),
          projectId: TEST_PROJECT_ID,
          maxConcurrentPerUser: 5,
          maxConcurrentTotal: 10,
          maxPerWindowPerProject: 50,
          quotaWindowStart: '2000-01-01T00:00:00.000Z',
        },
      )

      // A start reaps its own caller: sweeping everyone's can fill the batch
      // without reaching the session actually in this user's way.
      const reaped = await reapTestSessions(
        { db: mockDb, runner, limits: EXPIRED_LIMITS },
        { userId: TEST_USER_ID },
      )
      expect(reaped).toBe(1)
      expect(runner.stopped).not.toContain('theirs')
    })
  })
})

const LIMITS = resolveTestSessionLimits()
const FUTURE = {
  idle: '2099-01-01T00:00:00.000Z',
  started: '2099-01-01T00:00:00.000Z',
  starting: '2099-01-01T00:00:00.000Z',
}
// Minimum windows, so a session started microseconds ago is already past the
// hard lifetime once the clock is read.
const EXPIRED_LIMITS = { ...LIMITS, idleMs: 0, maxLifetimeMs: 0, startTimeoutMs: 0 }
