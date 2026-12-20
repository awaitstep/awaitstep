import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  bundledNodeDefinitions,
  httpRequestDefinition,
  presetPermissions,
  type KeyPreset,
} from '@awaitstep/ir'
import { ORG_GRANT_PLACES } from '../mcp/tools/account.js'
import { BATCH_REFUSED, MCP_CALLS_PER_MINUTE } from '../mcp/server.js'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'
import { FakeTestSessionRunner } from './helpers.js'
import { buildNodeRegistry } from '../lib/node-registry.js'
import { MCP_TOOLS } from '../mcp/tools/index.js'
import { BUILD_IR } from './fixtures/mcp-build-ir.js'
import { SKILLS } from '../mcp/skills/pack.gen.js'
import { FILE_NOTE, OVER_THIS_CONNECTION } from '../mcp/skills/instructions.js'

// An agent app builds, deploys and runs through the MCP tools, each calling
// the API with the app's own token. These hold that a tool reaches only what
// its grant reaches, and refuses what its permissions don't give.

const CLIENT_ID = 'https://agent.example/client.json'

let h: SqliteApp

/** Agent tokens: `agent-<grantId>` opens that grant, as the real verifier would. */
function createApp(testSessionRunner?: FakeTestSessionRunner) {
  return createSqliteApp({
    ...(testSessionRunner && { testSessionRunner }),
    // The client's address comes from one header, as behind Cloudflare.
    clientIpPolicy: { mode: 'edge', header: 'cf-connecting-ip' },
    nodeRegistry: buildNodeRegistry({ definitions: [...bundledNodeDefinitions], templates: {} }),
    mcp: {
      resource: 'https://app.example/api/mcp',
      tokens: async (request) => {
        const token = request.headers.get('authorization')?.match(/^Bearer agent-(.+)$/)?.[1]
        return token ? { grantId: token, clientId: CLIENT_ID } : null
      },
      challenge: async () => 'Bearer resource_metadata="https://app.example/.well-known/x"',
    },
  })
}

/** A grant someone (Ama, unless named) gave an agent app, at a place, with a preset grid. */
async function grant(
  id: string,
  at:
    | { level: 'organization' }
    | { level: 'project'; projectId: string }
    | { level: 'workspace'; workspaceId: string },
  preset: KeyPreset,
  userId = 'u-ama',
) {
  const place =
    at.level === 'workspace'
      ? { level: 'workspace' as const, projectId: 'p-101', workspaceId: at.workspaceId }
      : at
  await h.seed.key(id, userId, place, presetPermissions(at.level, preset))
  await h.db
    .update(h.schema.apiKeys)
    .set({ source: 'oauth', oauthClientId: CLIENT_ID })
    .where(eq(h.schema.apiKeys.id, id))
}

interface ToolAnswer {
  isError?: boolean
  text: string
}

function postMcp(grantId: string, body: unknown, address = '198.51.100.1') {
  return h.app.request('/api/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer agent-${grantId}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'cf-connecting-ip': address,
    },
    body: JSON.stringify(body),
  })
}

async function rpc(
  grantId: string,
  method: string,
  params: Record<string, unknown>,
  address?: string,
) {
  const res = await postMcp(grantId, { jsonrpc: '2.0', id: 1, method, params }, address)
  expect(res.status).toBe(200)
  // The answer is one server-sent event: its data line is the JSON-RPC reply.
  const data = (await res.text()).split('\n').find((line) => line.startsWith('data: '))
  return JSON.parse(data!.slice('data: '.length)) as {
    result?: Record<string, unknown>
    error?: { message: string }
  }
}

async function call(
  grantId: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolAnswer> {
  const { result, error } = await rpc(grantId, 'tools/call', { name, arguments: args })
  if (error) return { isError: true, text: error.message }
  const content = result!.content as { text: string }[]
  return { isError: result!.isError as boolean | undefined, text: content[0]!.text }
}

const parsed = (answer: ToolAnswer) => {
  expect(answer.isError, answer.text).toBeFalsy()
  return JSON.parse(answer.text)
}

beforeEach(async () => {
  h = createApp()
  await seedAcme(h)
  await grant('g-sales', { level: 'workspace', workspaceId: 'ws-sales' }, 'full')
  await grant('g-sales-read', { level: 'workspace', workspaceId: 'ws-sales' }, 'read')
  await grant('g-101', { level: 'project', projectId: 'p-101' }, 'read')
})

describe('the tool list', () => {
  it('marks what changes nothing, what writes, and what acts outside AwaitStep', async () => {
    const { result } = await rpc('g-sales', 'tools/list', {})
    const tools = result!.tools as { name: string; annotations: Record<string, boolean> }[]
    expect(tools.map((t) => t.name)).toEqual(MCP_TOOLS.map((t) => t.name))
    const hints = Object.fromEntries(tools.map((t) => [t.name, t.annotations]))
    for (const name of ['list_workflows', 'get_workflow_graph', 'check_workflow', 'get_run']) {
      expect(hints[name]).toEqual({ readOnlyHint: true, openWorldHint: false })
    }
    expect(hints.create_workflow).toMatchObject({ readOnlyHint: false, destructiveHint: false })
    expect(hints.save_workflow).toMatchObject({ readOnlyHint: false, destructiveHint: true })
    for (const name of ['get_test_run', 'get_deploy_preview']) {
      expect(hints[name]).toEqual({ readOnlyHint: true, openWorldHint: false })
    }
    for (const name of ['deploy_workflow', 'run_workflow', 'test_workflow', 'test_schedules']) {
      expect(hints[name]).toEqual({
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: true,
      })
    }
  })

  it('lists every skill when it connects, with the rule to read the matching one first', async () => {
    const { result } = await rpc('g-sales', 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    })
    const instructions = result!.instructions as string
    expect(instructions).toContain('read the skill below that matches the request')
    for (const skill of SKILLS)
      expect(instructions).toContain(`- ${skill.name}: ${skill.description}`)
    // Every REST call the map names a tool for has that tool, and no tool is left unnamed.
    const names = MCP_TOOLS.map((t) => t.name)
    for (const tool of instructions
      .match(/→ ([a-z_, ()]+)/g)!
      .flatMap((m) => m.match(/[a-z]+_[a-z_]+/g) ?? [])) {
      expect(names).toContain(tool)
    }
    for (const name of names) expect(instructions, name).toContain(name)
  })
})

describe('list_places', () => {
  it('names a workspace grant’s workspace and nothing beside it', async () => {
    expect(parsed(await call('g-sales', 'list_places')).places).toEqual([
      { kind: 'workspace', id: 'ws-sales', name: 'Sales', slug: 'sales', projectId: 'p-101' },
    ])
  })

  it('tells an organization grant it does no workflow work, and lists nothing', async () => {
    await grant('g-org', { level: 'organization' }, 'full')
    expect(parsed(await call('g-org', 'list_places'))).toEqual({
      places: [],
      note: ORG_GRANT_PLACES,
    })
    const answer = await call('g-org', 'list_workflows', { projectId: 'p-101' })
    expect(answer.isError).toBe(true)
    expect(answer.text).toContain('HTTP 403')
  })

  it('lists a project grant’s workspaces it may open, and not another project’s', async () => {
    const own = parsed(await call('g-101', 'list_workspaces', { projectId: 'p-101' }))
    expect(own.data.map((w: { id: string }) => w.id).sort()).toEqual(['ws-ops', 'ws-sales'])
    const other = await call('g-101', 'list_workspaces', { projectId: 'p-202' })
    expect(other.isError).toBe(true)
    expect(other.text).toMatch(/HTTP 40[34]/)
  })

  it('names a project grant’s project', async () => {
    expect(parsed(await call('g-101', 'list_places')).places).toEqual([
      {
        kind: 'project',
        id: 'p-101',
        name: 'Project 101',
        slug: 'project-101',
        projectId: 'p-101',
      },
    ])
  })
})

describe('building a workflow', () => {
  it('creates, saves, reads back, refuses a stale save and checks', async () => {
    const created = parsed(await call('g-sales', 'create_workflow', { name: 'Order follow-up' }))
    expect(created).toMatchObject({ name: 'Order follow-up', workspaceId: 'ws-sales' })

    const first = parsed(await call('g-sales', 'save_workflow', { id: created.id, ir: BUILD_IR }))
    expect(first.graphHash).toEqual(expect.any(String))

    const graph = parsed(await call('g-sales', 'get_workflow_graph', { id: created.id }))
    expect(graph).toMatchObject({
      workflow: { id: created.id, name: 'Order follow-up', workspaceId: 'ws-sales' },
      version: { number: 1 },
      graphHash: first.graphHash,
    })
    expect(graph.ir.entryNodeId).toBe(BUILD_IR.entryNodeId)

    // The graph changed (metadata is not part of it): a node moved.
    const moved = {
      ...BUILD_IR,
      nodes: BUILD_IR.nodes.map((n) => ({ ...n, position: { x: 40, y: n.position.y } })),
    }
    const second = parsed(
      await call('g-sales', 'save_workflow', {
        id: created.id,
        ir: moved,
        baseGraphHash: graph.graphHash,
      }),
    )
    // Someone else's save came first: the old hash is refused with the current one.
    const stale = await call('g-sales', 'save_workflow', {
      id: created.id,
      ir: BUILD_IR,
      baseGraphHash: graph.graphHash,
    })
    expect(stale.isError).toBe(true)
    expect(stale.text).toContain('HTTP 409')
    expect(stale.text).toContain(second.graphHash)

    expect(parsed(await call('g-sales', 'check_workflow', { id: created.id }))).toHaveProperty('ok')
  })

  it('reads a workflow with no version, and one whose stored graph cannot be read, as no graph', async () => {
    expect(parsed(await call('g-sales', 'get_workflow_graph', { id: 'wf-sales' }))).toMatchObject({
      workflow: { id: 'wf-sales' },
      version: null,
      ir: null,
      graphHash: null,
    })
    await h.db.insert(h.schema.workflowVersions).values({
      id: 'v-broken',
      workflowId: 'wf-sales',
      version: 1,
      ir: '{not json',
      createdBy: 'u-ama',
      createdAt: '2026-10-28T00:00:00.000Z',
    })
    const broken = parsed(await call('g-sales', 'get_workflow_graph', { id: 'wf-sales' }))
    expect(broken).toMatchObject({ version: { id: 'v-broken', number: 1 }, ir: null })
  })

  it('serves an older stored graph migrated to the current IR', async () => {
    const { irVersion: _current, ...legacy } = BUILD_IR
    await h.db.insert(h.schema.workflowVersions).values({
      id: 'v-old',
      workflowId: 'wf-sales',
      version: 1,
      ir: JSON.stringify(legacy),
      createdBy: 'u-ama',
      createdAt: '2026-10-28T00:00:00.000Z',
    })
    const graph = parsed(await call('g-sales', 'get_workflow_graph', { id: 'wf-sales' }))
    expect(graph.ir.irVersion).toBe(BUILD_IR.irVersion)
  })

  it('refuses a graph the canvas would refuse, with the same reasons', async () => {
    const broken = { ...BUILD_IR, entryNodeId: 'missing' }
    const answer = await call('g-sales', 'save_workflow', { id: 'wf-sales', ir: broken })
    expect(answer.isError).toBe(true)
    expect(answer.text).toContain('HTTP 400')
    expect(answer.text).toContain('Invalid IR')
  })
})

describe('a read-only grant', () => {
  it('reads, and is refused every write and every act with the permission named', async () => {
    expect(parsed(await call('g-sales-read', 'get_workflow', { id: 'wf-sales' }))).toMatchObject({
      id: 'wf-sales',
    })
    const refusals = await Promise.all([
      call('g-sales-read', 'create_workflow', { name: 'x' }),
      call('g-sales-read', 'save_workflow', { id: 'wf-sales', ir: BUILD_IR }),
      call('g-sales-read', 'deploy_workflow', { id: 'wf-sales', connectionId: 'c-1' }),
      call('g-sales-read', 'run_workflow', { id: 'wf-sales' }),
    ])
    for (const [answer, cell] of [
      [refusals[0], 'workflows:write'],
      [refusals[1], 'workflows:write'],
      [refusals[2], 'workflows:deploy'],
      [refusals[3], 'workflows:run'],
    ] as const) {
      expect(answer.isError).toBe(true)
      expect(answer.text).toContain('HTTP 403')
      expect(answer.text).toContain(cell)
    }
  })
})

describe('reaching outside the grant', () => {
  beforeEach(async () => {
    await h.seed.workflow('wf-202', 'p-202', 'ws-202', 'In 202')
    await h.seed.workflow('wf-globex', 'p-g', 'ws-g', 'At Globex')
    await h.db.insert(h.schema.workflowRuns).values({
      id: 'r-ops',
      workflowId: 'wf-ops',
      instanceId: 'r-ops',
      status: 'complete',
      createdAt: '2026-10-28T00:00:00.000Z',
      updatedAt: '2026-10-28T00:00:00.000Z',
    })
  })

  // Every tool that takes a workflow id, with what else it needs.
  const byWorkflow: [string, Record<string, unknown>][] = [
    ['get_workflow', {}],
    ['get_workflow_graph', {}],
    ['save_workflow', { ir: BUILD_IR }],
    ['check_workflow', {}],
    ['list_deploy_targets', {}],
    ['deploy_workflow', { connectionId: 'c-1' }],
    ['get_deploy_preview', { connectionId: 'c-1' }],
    ['test_workflow', {}],
    ['take_down_workflow', { connectionId: 'c-1' }],
    ['delete_workflow', {}],
    ['run_workflow', {}],
    ['list_runs', {}],
    ['get_run', { runId: 'r-ops' }],
    ['get_run_steps', { runId: 'r-ops' }],
    ['get_run_step', { runId: 'r-ops', stepId: 's-1' }],
  ]

  it.each(
    byWorkflow.flatMap(([tool, args]) =>
      [
        ['another workspace', 'wf-ops', {}],
        ['another workspace, named', 'wf-ops', { workspaceId: 'ws-ops' }],
        ['another project', 'wf-202', { projectId: 'p-202' }],
        ['another organization', 'wf-globex', { projectId: 'p-g', workspaceId: 'ws-g' }],
      ].map(([where, id, place]) => [tool, where, { ...args, id, ...(place as object) }] as const),
    ),
  )('%s does not reach a workflow in %s', async (tool, _where, args) => {
    const answer = await call('g-sales', tool, args)
    expect(answer.isError).toBe(true)
    expect(answer.text).toMatch(/HTTP 40[34]/)
    expect(answer.text).not.toContain('In ops')
    expect(answer.text).not.toContain('At Globex')
  })

  it('does not read another workflow’s run through its own workflow', async () => {
    for (const tool of ['get_run', 'get_run_step']) {
      const answer = await call('g-sales', tool, { id: 'wf-sales', runId: 'r-ops', stepId: 's-1' })
      expect(answer.isError).toBe(true)
      expect(answer.text).toContain('HTTP 404')
    }
    // The steps read checks the run in its statement: a foreign run reads as no steps.
    expect(
      parsed(await call('g-sales', 'get_run_steps', { id: 'wf-sales', runId: 'r-ops' })),
    ).toEqual({ data: [] })
  })

  it('refuses an id that would step out of its route', async () => {
    // `steps/..` would resolve to the run's own route and answer it.
    for (const [tool, args] of [
      ['get_workflow', { id: '..' }],
      ['get_workflow', { id: '.' }],
      ['get_run_step', { id: 'wf-sales', runId: 'r-ops', stepId: '..' }],
    ] as const) {
      const answer = await call('g-sales', tool, args)
      expect(answer.isError).toBe(true)
      expect(answer.text).toContain('Not an id')
      expect(answer.text).not.toContain('HTTP')
    }
    // Encoded, a slash stays inside the id and finds nothing.
    const slashed = await call('g-sales', 'get_workflow', { id: '../workflows' })
    expect(slashed.isError).toBe(true)
    expect(slashed.text).toContain('HTTP 404')
  })
})

describe('nodes and skills', () => {
  it('lists every node in one short line, and reads one in full', async () => {
    const catalog = parsed(await call('g-sales', 'list_nodes')) as Record<string, unknown>[]
    const http = catalog.find((n) => n.id === 'http_request')
    expect(Object.keys(http!).sort()).toEqual(['category', 'description', 'id', 'name', 'version'])
    const full = parsed(await call('g-sales', 'get_node', { nodeId: 'http_request' }))
    expect(full).toHaveProperty('configSchema')
  })

  it('lists its own organization’s installed nodes, never another’s', async () => {
    const install = (id: string, organizationId: string) =>
      h.db.insert(h.schema.installedNodes).values({
        id: `i-${id}`,
        organizationId,
        nodeId: id,
        version: '1.0.0',
        bundle: JSON.stringify({
          definition: { ...httpRequestDefinition, id, name: id },
          templates: { cloudflare: 'export default {}' },
        }),
        installedBy: 'u-ama',
        installedAt: '2026-10-28T00:00:00.000Z',
        updatedAt: '2026-10-28T00:00:00.000Z',
      })
    await install('acme_crm', 'org-acme')
    await install('globex_crm', 'org-globex')
    const ids = (parsed(await call('g-sales', 'list_nodes')) as { id: string }[]).map((n) => n.id)
    expect(ids).toContain('acme_crm')
    expect(ids).not.toContain('globex_crm')
    expect(parsed(await call('g-sales', 'get_node', { nodeId: 'acme_crm' }))).toMatchObject({
      id: 'acme_crm',
    })
    const other = await call('g-sales', 'get_node', { nodeId: 'globex_crm' })
    expect(other.isError).toBe(true)
    expect(other.text).toContain('HTTP 404')
  })

  it('serves a skill with the list of its files, and each file by that path', async () => {
    const listed = parsed(await call('g-sales', 'list_skills')) as { name: string }[]
    expect(listed.map((s) => s.name)).toContain('awaitstep-n8n')
    const skill = await call('g-sales', 'read_skill', { name: 'awaitstep-n8n' })
    // An app that drops the connect message still learns how the REST calls map.
    expect(skill.text.startsWith(OVER_THIS_CONNECTION)).toBe(true)
    expect(skill.text).toContain('# Convert an n8n workflow')
    expect(skill.text).toContain('- references/node-map.md')
    const page = await call('g-sales', 'read_skill_file', {
      name: 'awaitstep-workflows',
      path: 'references/ir.md',
    })
    expect(page.text).toContain('entryNodeId')
    // A file read on its own still says not to ask for a key: the skills' setup pages do.
    expect(page.text.startsWith(FILE_NOTE)).toBe(true)
    expect(OVER_THIS_CONNECTION).toContain('Never ask the person for an API key')
  })

  it('serves only the pack’s own files', async () => {
    for (const path of ['../awaitstep/SKILL.md', '/etc/passwd', 'constructor', '__proto__']) {
      const answer = await call('g-sales', 'read_skill_file', { name: 'awaitstep-n8n', path })
      expect(answer.isError, path).toBe(true)
      expect(answer.text).toContain('No file')
    }
    expect((await call('g-sales', 'read_skill', { name: 'secrets' })).isError).toBe(true)
  })
})

describe('testing before a deploy', () => {
  let runner: FakeTestSessionRunner

  beforeEach(async () => {
    runner = new FakeTestSessionRunner()
    h = createApp(runner)
    await seedAcme(h)
    await grant('g-sales', { level: 'workspace', workspaceId: 'ws-sales' }, 'full')
    await grant('g-sales-read', { level: 'workspace', workspaceId: 'ws-sales' }, 'read')
  })

  /** A workflow in Sales with BUILD_IR saved: what a test runs. */
  async function saved() {
    const created = parsed(await call('g-sales', 'create_workflow', { name: 'Order follow-up' }))
    parsed(await call('g-sales', 'save_workflow', { id: created.id, ir: BUILD_IR }))
    return created.id as string
  }

  const step = (status: 'running' | 'complete') => ({
    name: 'fetch order',
    kind: 'do' as const,
    index: 1,
    status,
    attemptCount: 1,
  })

  /** Each trigger logs one line, as a run would. */
  function logEachRun() {
    const trigger = runner.trigger.bind(runner)
    runner.trigger = async (handle, payload) => {
      const orderId = (payload as { orderId?: string }).orderId
      runner.logs_.push({
        timestamp: runner.logs_.length,
        stream: 'stdout',
        text: `order ${orderId}`,
      })
      return trigger(handle, payload)
    }
  }

  it('runs the saved version once with the payload, and returns the run, its steps and its own logs', async () => {
    const id = await saved()
    runner.instanceBody = { status: 'complete', output: { sent: true } }
    runner.instanceSteps = async () => ({ steps: [step('complete')] })
    logEachRun()

    const result = parsed(
      await call('g-sales', 'test_workflow', { id, payload: { orderId: 'o-1' } }),
    )
    expect(runner.triggers).toEqual([{ sessionId: result.sessionId, payload: { orderId: 'o-1' } }])
    expect(result).toMatchObject({
      instanceId: 'inst-1',
      done: true,
      run: { status: 'complete', output: { sent: true }, steps: [{ name: 'fetch order' }] },
      logs: [{ text: 'order o-1' }],
    })

    // A second test reuses the session: its logs are its own, never the first run's.
    await new Promise((resolve) => setTimeout(resolve, 1_100)) // one trigger a second
    const second = parsed(
      await call('g-sales', 'test_workflow', { id, payload: { orderId: 'o-2' } }),
    )
    expect(second.sessionId).toBe(result.sessionId)
    expect(second.logs).toEqual([expect.objectContaining({ text: 'order o-2' })])

    // Done testing: the session goes.
    parsed(await call('g-sales', 'stop_test', { sessionId: result.sessionId }))
    expect(runner.stopped).toEqual([result.sessionId])
  })

  it('hands back a run that outlasts the wait, and get_test_run reads it once it settles', async () => {
    const id = await saved()
    runner.instanceBody = { status: 'running' }
    runner.instanceSteps = async () => ({ steps: [step('running')] })
    const first = parsed(await call('g-sales', 'test_workflow', { id, waitSeconds: 0 }))
    expect(first).toMatchObject({ done: false, run: { status: 'running' } })
    expect(first.note).toContain('get_test_run')

    // Final, but a step still reads as open: not done yet.
    runner.instanceBody = { status: 'complete' }
    const ids = { sessionId: first.sessionId, instanceId: first.instanceId }
    expect(parsed(await call('g-sales', 'get_test_run', ids)).done).toBe(false)
    runner.instanceSteps = async () => ({ steps: [step('complete')] })
    expect(parsed(await call('g-sales', 'get_test_run', ids))).toMatchObject({
      done: true,
      run: { status: 'complete' },
    })
  })

  it('lets a Deploy and run grant test, refuses a read-only grant, and keeps each session to its owner', async () => {
    const id = await saved()
    await grant('g-dan', { level: 'workspace', workspaceId: 'ws-sales' }, 'deploy-run', 'u-dan')
    const dan = parsed(await call('g-dan', 'test_workflow', { id }))
    expect(dan.done).toBe(true)

    const refused = await call('g-sales-read', 'test_workflow', { id })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('HTTP 403')
    expect(refused.text).toContain('workflows:run')

    // Ama's app can't read or stop Dan's session.
    const ids = { sessionId: dan.sessionId, instanceId: dan.instanceId }
    for (const [tool, args] of [
      ['get_test_run', ids],
      ['stop_test', { sessionId: dan.sessionId }],
    ] as const) {
      const answer = await call('g-sales', tool, args)
      expect(answer.isError, tool).toBe(true)
      expect(answer.text, tool).toContain('HTTP 404')
    }
  })

  it('says so where the server runs no tests', async () => {
    h = createApp()
    await seedAcme(h)
    await grant('g-sales', { level: 'workspace', workspaceId: 'ws-sales' }, 'full')
    const answer = await call('g-sales', 'test_workflow', { id: await saved() })
    expect(answer.isError).toBe(true)
    expect(answer.text).toContain('HTTP 501')
    expect(answer.text).toContain('Test sessions are not available here')
  })
})

describe('run_workflow', () => {
  const runWorkflow = MCP_TOOLS.find((t) => t.name === 'run_workflow')!

  async function runWith(answer: Response, args: Record<string, unknown>) {
    const calls: { path: string; init?: { method?: string; body?: unknown } }[] = []
    const result = await runWorkflow.run(args as never, {
      grant: {} as never,
      places: async () => [],
      callApi: async (path, init) => {
        calls.push({ path, init })
        return answer
      },
    })
    return { result, call: calls[0]! }
  }

  it('sends only the account, so a workflow’s own URL gets no place it wasn’t sent', async () => {
    const { call } = await runWith(Response.json({ runId: 'r-1' }, { status: 201 }), {
      id: 'wf-sales',
      projectId: 'p-101',
      workspaceId: 'ws-sales',
      account: 'c-1',
    })
    expect(call.path).toBe('/api/run/wf-sales?account=c-1')
    // No input: no body, so the run has no params rather than `{}`.
    expect(call.init).toEqual({ method: 'POST' })
  })

  it('reports a function that failed, or gave no answer, as an error, and a cut body as cut', async () => {
    const failed = new Response('upstream gone', {
      status: 504,
      headers: { 'X-AwaitStep-Run-Id': 'r-1', 'X-AwaitStep-Body-Truncated': 'true' },
    })
    const { result } = await runWith(failed, { id: 'wf-fn', input: { a: 1 } })
    expect(result.isError).toBe(true)
    const body = JSON.parse((result.content[0] as { text: string }).text)
    expect(body).toMatchObject({
      runId: 'r-1',
      status: 504,
      truncated: true,
      body: 'upstream gone',
    })
  })
})

describe('limits', () => {
  it('counts a tool’s API calls against the agent app’s own address, not one shared bucket', async () => {
    const listFrom = (address: string) =>
      rpc('g-sales', 'tools/call', { name: 'list_workflows', arguments: {} }, address)
    // Address A spends the API's per-address minute (200) on its own.
    for (let i = 0; i < 200; i++) {
      await h.app.request('/api/workflows', { headers: { 'cf-connecting-ip': '203.0.113.7' } })
    }
    const fromA = (await listFrom('203.0.113.7')).result!
    expect(fromA.isError).toBe(true)
    expect((fromA.content as { text: string }[])[0]!.text).toContain('HTTP 429')
    const fromB = (await listFrom('203.0.113.8')).result!
    expect(fromB.isError).toBeFalsy()
  })

  it('refuses a batch: one message per request', async () => {
    const one = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
    const res = await postMcp('g-sales', [one, { ...one, id: 2 }])
    expect(res.status).toBe(400)
    expect((await res.json()).error.message).toBe(BATCH_REFUSED)
  })

  it('limits each connection’s calls a minute, and not another’s', async () => {
    const whoami = (grantId: string) =>
      postMcp(grantId, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'whoami', arguments: {} },
      })
    for (let i = 0; i < MCP_CALLS_PER_MINUTE; i++)
      expect((await whoami('g-sales')).status).toBe(200)
    expect((await whoami('g-sales')).status).toBe(429)
    expect((await whoami('g-101')).status).toBe(200)
  })
})
