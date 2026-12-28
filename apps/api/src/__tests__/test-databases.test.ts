import { beforeEach, describe, expect, it } from 'vitest'
import { hyperdriveTestDatabases } from '@awaitstep/provider-cloudflare'
import { presetPermissions } from '@awaitstep/ir'
import { hashApiKey } from '../lib/api-key-hash.js'
import {
  createTestApp,
  FakeTestSessionRunner,
  mockDb,
  resetStore,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
  TEST_WORKSPACE_ID,
} from './helpers.js'

const CONNECTION = 'postgres://app:pw-7731@db.example.com:5432/shop'

function ir(code: string) {
  return {
    metadata: { name: 'test', version: 1, createdAt: '', updatedAt: '' },
    nodes: [
      {
        id: 'step-1',
        type: 'step',
        name: 'Query',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { code },
      },
    ],
    edges: [],
    entryNodeId: 'step-1',
  }
}

const ONE = 'return env.HYPERDRIVE.connectionString.length'
const TWO = 'return env.HYPERDRIVE.connectionString + env.HYPERDRIVE_REPORTS.connectionString'

function url(path: string) {
  return `/api/workflows/wf-1${path}?projectId=${TEST_PROJECT_ID}`
}

describe('test databases', () => {
  let runner: FakeTestSessionRunner
  let app: ReturnType<typeof createTestApp>

  async function save(code: string) {
    const res = await app.request(url('/versions'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ir: ir(code) }),
    })
    expect(res.ok).toBe(true)
  }

  function put(binding: string, connectionString: string, headers: Record<string, string> = {}) {
    return app.request(url(`/test-databases/${binding}`), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ connectionString }),
    })
  }

  const start = () => app.request(url('/test-sessions'), { method: 'POST' })
  const blocked = async () =>
    ((await (await app.request(url('/page/test-start'))).json()) as { blocked: string | null })
      .blocked

  beforeEach(async () => {
    resetStore()
    runner = new FakeTestSessionRunner()
    runner.testDatabases = hyperdriveTestDatabases
    app = createTestApp({ testSessionRunner: runner })
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Test',
    })
  })

  it('refuses a session that misses one, naming the binding, before anything starts', async () => {
    await save(TWO)
    await put('HYPERDRIVE', CONNECTION)

    const res = await start()
    expect(res.status).toBe(422)
    const { error } = (await res.json()) as { error: string }
    expect(error).toMatch(/^HYPERDRIVE_REPORTS needs a test database/)
    expect(await blocked()).toBe(error)
    expect(runner.started).toEqual([])
    expect((await (await app.request(url('/test-sessions'))).json()) as object).toMatchObject({
      session: null,
    })
  })

  it('names every binding that has none', async () => {
    await save(TWO)
    expect(await blocked()).toMatch(/^HYPERDRIVE and HYPERDRIVE_REPORTS each need a test database/)
  })

  it('hands the session the databases of the bindings it uses, and no other', async () => {
    await save(ONE)
    await put('HYPERDRIVE', CONNECTION)
    await put('LEFT_OVER', CONNECTION)

    expect(await blocked()).toBeNull()
    expect((await start()).status).toBe(201)
    expect(runner.targets[0]!.testDatabases).toEqual({ HYPERDRIVE: CONNECTION })
  })

  it('starts a new session when the database changed, not the one on the old database', async () => {
    await save(ONE)
    await put('HYPERDRIVE', CONNECTION)
    await start()
    expect(await (await start()).json()).toMatchObject({ reused: true })

    await put('HYPERDRIVE', CONNECTION.replace('db.', 'replica.'))
    expect(await (await start()).json()).toMatchObject({ reused: false })
    expect(runner.started).toHaveLength(2)
  })

  it('asks for none when nothing uses one, or the runner needs none', async () => {
    await save('return 1')
    expect(await blocked()).toBeNull()
    expect((await start()).status).toBe(201)

    delete runner.testDatabases
    await save(ONE)
    expect(await blocked()).toBeNull()
    expect((await start()).status).toBe(201)
    expect((await put('HYPERDRIVE', CONNECTION)).status).toBe(409)
  })

  it('never sends the connection string back', async () => {
    await save(ONE)
    const set = await put('HYPERDRIVE', CONNECTION)
    expect([set.status, await set.text()]).toEqual([204, ''])

    const bindings = await app.request(url('/page/bindings'))
    const text = await bindings.text()
    expect(JSON.parse(text)).toMatchObject({
      testDatabases: { kinds: ['hyperdrive'], set: ['HYPERDRIVE'], elsewhere: [] },
    })
    expect(text + (await (await start()).text())).not.toMatch(/pw-7731|db\.example\.com/)
  })

  it('names a binding only the project files use, for the list to offer it', async () => {
    await save(ONE)
    await mockDb.upsertWorkflowFiles([
      {
        id: 'f-1',
        workflowId: 'wf-1',
        path: 'lib/db.ts',
        source:
          "import { hyperdrive } from '#awaitstep/cloudflare'\nexport const reports = (env) => hyperdrive(env, 'reportsDb')\n",
        hash: 'h',
        size: 1,
      },
    ])
    const res = await app.request(url('/page/bindings'))
    expect(await res.json()).toMatchObject({
      testDatabases: { elsewhere: [{ name: 'reportsDb', kind: 'hyperdrive' }] },
    })
    expect(await blocked()).toMatch(/^reportsDb and HYPERDRIVE each need a test database/)
    await put('HYPERDRIVE', CONNECTION)
    expect((await put('reportsDb', CONNECTION)).status).toBe(204)
    expect(await blocked()).toBeNull()
  })

  it('asks to set it again when the stored one can no longer be read', async () => {
    await save(ONE)
    await mockDb.setTestDatabase({
      workflowId: 'wf-1',
      binding: 'HYPERDRIVE',
      connection: 'enc:not-an-address',
      updatedBy: null,
    })
    const res = await start()
    expect(res.status).toBe(422)
    expect(await res.text()).toContain('Set it again')
    expect(runner.started).toEqual([])
  })

  it('is refused without repeating the address, when the address cannot work', async () => {
    const res = await put('HYPERDRIVE', 'https://app:pw-7731@db.example.com/shop')
    expect(res.status).toBe(422)
    expect(await res.text()).not.toMatch(/pw-7731|example/)
    expect(await mockDb.listTestDatabaseNames('wf-1')).toEqual([])
  })

  it('is gone once removed', async () => {
    await save(ONE)
    await put('HYPERDRIVE', CONNECTION)
    const res = await app.request(url('/test-databases/HYPERDRIVE'), { method: 'DELETE' })
    expect(res.status).toBe(204)
    expect((await start()).status).toBe(422)
  })

  it('cannot be set by an access key, whatever it may do', async () => {
    const secret = 'ask_test-databases-full'
    await mockDb.createApiKey({
      id: 'key-full',
      level: 'workspace',
      organizationId: TEST_ORG_ID,
      projectId: TEST_PROJECT_ID,
      workspaceIds: [TEST_WORKSPACE_ID],
      createdBy: TEST_USER_ID,
      name: 'full',
      keyHash: await hashApiKey(secret),
      keyPrefix: secret.slice(0, 8),
      scopes: '["read","write","deploy"]',
      permissions: JSON.stringify(presetPermissions('workspace', 'full')),
    })
    const res = await put('HYPERDRIVE', CONNECTION, { Authorization: `Bearer ${secret}` })
    expect(res.status).toBe(403)
    expect(await mockDb.listTestDatabaseNames('wf-1')).toEqual([])
  })
})
