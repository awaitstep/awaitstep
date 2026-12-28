import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { bundledNodeDefinitions, type AssistantChat } from '@awaitstep/ir'
import type { AnswerPart, ModelAnswer, ModelRequest } from '../assistant/model/types.js'
import { ModelError } from '../assistant/model/types.js'
import { MCP_TOOLS } from '../mcp/tools/index.js'
import { assistantTools, WAITING_TOOLS } from '../assistant/tools.js'
import { assistantCalls } from '../lib/assistant-call.js'
import { buildNodeRegistry } from '../lib/node-registry.js'
import { createTokenCrypto } from '../lib/token-crypto.js'
import { BUILD_IR } from './fixtures/mcp-build-ir.js'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// The Assistant end to end but for the model: a script answers in its place,
// and every tool it calls runs through the app's own routes and database.

const SALES = 'org=acme&project=project-101&workspace=sales'
const SECRET = 'made-up-secret-value'

type Step = (request: ModelRequest) => Partial<ModelAnswer> | Promise<Partial<ModelAnswer>>
let script: Step[]
let asked: ModelRequest[]
let h: SqliteApp

const call = (name: string, input: unknown): AnswerPart => ({ type: 'call', id: name, name, input })
const calls =
  (...parts: AnswerPart[]): Step =>
  () => ({ parts, stop: 'calls' })
const says =
  (text: string): Step =>
  ({ onText }) => {
    onText(text)
    return { parts: [{ type: 'text', text }] }
  }

/** A graph of one node, by the name given. */
const ir = (name: string) => ({
  ...BUILD_IR,
  nodes: [
    {
      ...BUILD_IR.nodes[1]!,
      id: 'wait',
      name,
      data: { method: 'GET', url: 'https://api.example.com' },
    },
  ],
  edges: [],
  entryNodeId: 'wait',
})

async function send(user: string, body: Record<string, unknown>, place = SALES) {
  const res = await h.app.request(`/api/assistant/messages?${place}`, h.as(user, h.json(body)))
  const text = await res.text()
  const events = text
    .split('\n\n')
    .filter((block) => block.startsWith('event: '))
    .map((block) => {
      const [event, data] = block.split('\n')
      return { event: event!.slice(7), data: JSON.parse(data!.slice(6)) }
    })
  return { res, events, chatId: events[0]?.data.chatId as string, text }
}

async function read(user: string, chatId: string): Promise<AssistantChat> {
  const res = await h.app.request(`/api/assistant/chats/${chatId}?org=acme`, h.as(user))
  expect(res.status).toBe(200)
  return (await res.json()) as AssistantChat
}

const undo = (user: string, id: string, undone: boolean) =>
  post(user, `/undo/${id}`, { undone, workflowId: 'wf-sales' }, 'PUT')

const post = (user: string, path: string, body: unknown = {}, method = 'POST') =>
  h.app.request(`/api/assistant${path}?org=acme`, h.as(user, h.json(body, method)))

/** The answers the last request to the model held to its calls. */
const lastAnswers = () => {
  const last = asked.at(-1)!.messages.at(-1)!
  return last.role === 'tools' ? last.answers : []
}

const graph = async (id = 'wf-sales') => {
  const latest = await h.adapter.getLatestVersion(id)
  return latest && (JSON.parse(latest.ir) as { nodes: { name: string }[] }).nodes[0]!.name
}

beforeEach(async () => {
  script = []
  asked = []
  h = createSqliteApp({
    tokenCrypto: await createTokenCrypto('ab'.repeat(32)),
    nodeRegistry: buildNodeRegistry({ definitions: [...bundledNodeDefinitions], templates: {} }),
    assistant: {
      limits: { rounds: 3, history: 4_000 },
      client: async (request) => {
        asked.push({ ...request, messages: [...request.messages] })
        const step = script.shift()
        if (!step) throw new Error('The script has no more answers')
        return { parts: [], native: null, stop: 'end', ...(await step(request)) }
      },
    },
  })
  await seedAcme(h)
  await h.adapter.assistantSettings.saveModel('org-acme', {
    provider: 'anthropic',
    model: 'claude-sonnet-5-6',
    address: null,
    key: 'made-up-key',
    setBy: 'u-ama',
    now: '2026-12-28T10:00:00.000Z',
    revision: 'r1',
    opened: null,
  })
})

describe('a chat', () => {
  it('streams its answer, and reads the same afterwards, to its person alone', async () => {
    script = [says('Hello there')]
    const { events, chatId } = await send('u-dan', { text: 'Hi' })
    expect(events.map((e) => e.event)).toEqual(['begun', 'text', 'ended'])
    expect(await read('u-dan', chatId)).toMatchObject({
      title: 'Hi',
      turns: [{ text: 'Hi', answer: 'Hello there', state: 'done', reason: null }],
    })
    for (const other of ['u-ama', 'u-cleo']) {
      const res = await h.app.request(`/api/assistant/chats/${chatId}?org=acme`, h.as(other))
      expect(res.status).toBe(404)
      expect((await send(other, { text: 'And?', chatId })).res.status).toBe(404)
    }
    expect(asked).toHaveLength(1)
  })

  it('sends the conversation back word for word, then the new message', async () => {
    script = [says('One'), says('Two')]
    const { chatId } = await send('u-dan', { text: 'First' })
    await send('u-dan', { text: 'Second', chatId })
    const [first, second] = asked
    expect(second!.messages.slice(0, 1)).toEqual(first!.messages)
    expect(second!.messages).toHaveLength(3)
    expect(second!.system).toBe(first!.system)
    expect(second!.tools).toEqual(first!.tools)
  })

  it('stops after its rounds, and says so', async () => {
    script = Array.from({ length: 4 }, () => calls(call('list_workflows', {})))
    const { chatId } = await send('u-dan', { text: 'Loop' })
    expect(asked).toHaveLength(3)
    expect((await read('u-dan', chatId)).turns[0]).toMatchObject({
      state: 'failed',
      reason: 'limit',
    })
  })

  it('remembers what a stopped answer did, and does nothing more', async () => {
    let chatId = ''
    script = [
      async () => {
        const row = await h.adapter.assistantChats.latestAbout(
          { organizationId: 'org-acme', userId: 'u-dan' },
          'wf-sales',
        )
        chatId = row.chatId!
        return { parts: [call('create_workflow', { name: 'One' }), stopping], stop: 'calls' }
      },
      says('Went on'),
    ]
    // The second call finds the turn stopped: Stop lands while the first one runs.
    const stopping = call('create_workflow', { name: 'Two' })
    const create = h.adapter.createWorkflow.bind(h.adapter)
    h.adapter.createWorkflow = async (...args) => {
      const made = await create(...args)
      expect((await post('u-dan', `/chats/${chatId}/stop`)).status).toBe(204)
      return made
    }
    await send('u-dan', { text: 'Make two', workflowId: 'wf-sales' })
    expect(asked).toHaveLength(1)
    expect((await read('u-dan', chatId)).turns[0]).toMatchObject({ state: 'stopped' })
    const names = await h.db.select({ name: h.schema.workflows.name }).from(h.schema.workflows)
    expect(names.map((row) => row.name)).toContain('One')
    expect(names.map((row) => row.name)).not.toContain('Two')

    await send('u-dan', { text: '', note: { kind: 'continue' }, chatId })
    const [, , answers] = asked.at(-1)!.messages
    expect(answers).toMatchObject({
      role: 'tools',
      answers: [
        { name: 'create_workflow', text: expect.stringContaining('One'), isError: false },
        { name: 'create_workflow', isError: true },
      ],
    })
  })

  it('makes a workflow in the workspace the message was sent for, not the project’s oldest', async () => {
    script = [calls(call('create_workflow', { name: 'Here' })), says('Made it.')]
    const { chatId } = await send(
      'u-ama',
      { text: 'Make one' },
      'org=acme&project=project-101&workspace=ops',
    )
    expect((await read('u-ama', chatId)).workflow).toMatchObject({ name: 'Here', workspace: 'ops' })
  })

  it('says where a workflow it made is, apart from where the chat was held', async () => {
    script = [
      calls(call('create_workflow', { name: 'There', workspaceId: 'ws-ops' })),
      says('Made it.'),
    ]
    const { chatId, events } = await send('u-ama', { text: 'Make one in Ops' })
    const ops = { project: 'project-101', workspace: 'ops' }
    expect(events.find(({ event }) => event === 'workflow')?.data).toMatchObject(ops)
    const chat = await read('u-ama', chatId)
    expect(chat.workflow).toMatchObject(ops)
    expect(chat.place).toEqual({ project: 'project-101', workspace: 'sales' })

    script = [calls(call('delete_workflow', { id: 'wf-ops' })), says('Press Delete')]
    await send('u-ama', { text: 'Delete the one in Ops', chatId })
    expect((await read('u-ama', chatId)).workflows).toEqual({ 'wf-ops': ops })
  })

  it('gives a chat no place once its person can’t build in the workspace it was held in', async () => {
    script = [says('Hello')]
    const { chatId } = await send('u-dan', { text: 'Hi' })
    expect((await read('u-dan', chatId)).place).toEqual({
      project: 'project-101',
      workspace: 'sales',
    })
    const { projectMembers, workspaceMembers } = h.schema
    await h.db.delete(workspaceMembers).where(eq(workspaceMembers.userId, 'u-dan'))
    await h.db.delete(projectMembers).where(eq(projectMembers.userId, 'u-dan'))
    expect((await read('u-dan', chatId)).place).toBeNull()
  })

  it('leaves out the oldest answers of its tools when they are too long together', async () => {
    script = [calls(call('list_nodes', {})), says('Read')]
    const { chatId } = await send('u-dan', { text: 'One' })
    for (const text of ['Two', 'Three']) {
      script = [calls(call('list_nodes', {})), says('Read')]
      await send('u-dan', { text, chatId })
    }
    const sent = asked.at(-2)!.messages
    expect(sent.filter((m) => m.role === 'tools')).toHaveLength(1)
    expect(sent[0]).toMatchObject({ text: expect.stringContaining('left out here') })
  })

  it.each(['key', 'credit', 'busy', 'cut', 'too-long'] as const)(
    'says why its model did not answer: %s, without the provider’s words',
    async (problem) => {
      script = [
        () => {
          throw new ModelError(problem, 'the provider said something private')
        },
      ]
      const { chatId, text } = await send('u-dan', { text: 'Hi' })
      const chat = await read('u-dan', chatId)
      expect(chat.turns[0]).toMatchObject({ state: 'failed', reason: problem })
      expect(text + JSON.stringify(chat)).not.toContain('private')
    },
  )

  it('ends an answer that is going on when it is switched off, or its model is taken away', async () => {
    const { assistantSettings } = h.adapter
    const withdraw: [string, () => Promise<unknown>][] = [
      ['off', () => assistantSettings.setOff('org-acme', true)],
      ['no-model', () => assistantSettings.removeModel('org-acme', 'r1')],
    ]
    for (const [i, [reason, taken]] of withdraw.entries()) {
      if (i > 0) await assistantSettings.setOff('org-acme', false)
      script = [
        async () => {
          await taken()
          return { parts: [call('delete_workflow', { id: 'wf-sales' })], stop: 'calls' }
        },
        says('Never asked'),
      ]
      const { events } = await send('u-dan', { text: 'Go' })
      expect(events.at(-1)!.data).toMatchObject({ state: 'failed', reason })
      expect(script).toHaveLength(1)
    }
  })

  it('answers in three chats at once and no more', async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    const slow: Step = async () => {
      await held
      return { parts: [{ type: 'text', text: 'Done' }] }
    }
    script = [slow, slow, slow]
    const going = [1, 2, 3].map((n) => send('u-dan', { text: `Chat ${n}` }))
    await vi.waitFor(() => expect(asked).toHaveLength(3))
    const fourth = await send('u-dan', { text: 'Chat 4' })
    expect(fourth.res.status).toBe(429)
    release()
    for (const { res } of await Promise.all(going)) expect(res.status).toBe(200)
  })

  it('is refused before anything is asked when off, or with no model', async () => {
    await h.adapter.assistantSettings.setOff('org-acme', true)
    expect(await (await send('u-dan', { text: 'Hi' })).res.status).toBe(409)
    await h.adapter.assistantSettings.setOff('org-acme', false)
    await h.adapter.assistantSettings.removeModel('org-acme', 'r1')
    expect(JSON.parse((await send('u-dan', { text: 'Hi' })).text)).toMatchObject({
      problem: 'no-model',
    })
    expect(asked).toHaveLength(0)
  })
})

describe('its tools', () => {
  it('change only what the person may change', async () => {
    const save = call('save_workflow', { id: 'wf-sales', ir: ir('By a viewer') })
    script = [calls(save), says('No')]
    await send('u-eve', { text: 'Change it', workflowId: 'wf-sales' })
    expect(lastAnswers()).toMatchObject([{ isError: true }])
    expect(lastAnswers()[0]!.text).toContain('Editor')
    expect(await graph()).toBeNull()

    // Gus edits Ops alone: Sales is not there for him, by its id either.
    script = [calls(call('get_workflow', { id: 'wf-sales' }), save), says('No')]
    await send('u-gus', { text: 'Read it' }, 'org=acme&project=project-101&workspace=ops')
    expect(lastAnswers().map((a) => a.text)).toEqual([
      expect.stringContaining('404'),
      expect.stringContaining('404'),
    ])
  })

  it('stop at the project the chat is in, and for someone removed meanwhile', async () => {
    await h.seed.workflow('wf-202', 'p-202', 'ws-202', 'Elsewhere')
    script = [
      calls(call('get_workflow', { id: 'wf-202' })),
      async () => {
        await h.db.delete(h.schema.member).where(eq(h.schema.member.userId, 'u-ama'))
        return { parts: [call('list_workflows', {})], stop: 'calls' }
      },
      says('No'),
    ]
    await send('u-ama', { text: 'Look around' })
    expect(asked[1]!.messages.at(-1)).toMatchObject({ answers: [{ isError: true }] })
    // Not a word more is asked of the model, or of a tool, for them.
    expect(asked).toHaveLength(2)
    expect(script).toHaveLength(1)
  })

  it('never hold a secret’s value, whichever is called', async () => {
    const variable = { name: 'API_TOKEN', value: SECRET, isSecret: true }
    const own = { envVars: [{ ...variable, name: 'OWN_TOKEN' }] }
    const at = (path: string) => `/api${path}?${SALES}`
    const made = await h.app.request(at('/env-vars'), h.as('u-ama', h.json(variable)))
    expect(made.status).toBe(201)
    const set = await h.app.request(at('/workflows/wf-sales'), h.as('u-ama', h.json(own, 'PATCH')))
    expect(set.status).toBe(200)
    const everything = assistantTools()
      .filter((tool) => tool.effect === 'read' && !tool.name.startsWith('read_skill'))
      .map((tool) => call(tool.name, { id: 'wf-sales', projectId: 'p-101', path: 'index.ts' }))
    script = [
      calls(call('save_workflow', { id: 'wf-sales', ir: ir('Reads it') })),
      calls(...everything),
      says('Done'),
    ]
    await send('u-ama', { text: 'Read all of it' })
    const texts = JSON.stringify(asked)
    expect(texts).toContain('API_TOKEN')
    expect(texts).toContain('OWN_TOKEN')
    expect(texts).not.toContain(SECRET)
  })

  it('leave out what only a person does, and every tool that acts outside waits', () => {
    const names = assistantTools().map((tool) => tool.name)
    for (const name of ['set_variable', 'delete_variable', 'delete_library_item', 'test_schedules'])
      expect(names).not.toContain(name)
    for (const tool of MCP_TOOLS.filter((t) => t.effect === 'external')) {
      if (names.includes(tool.name)) expect(WAITING_TOOLS).toHaveProperty(tool.name)
    }
  })

  it('do not save over a version they have not read', async () => {
    script = [
      calls(call('save_workflow', { id: 'wf-sales', ir: ir('First') })),
      calls(call('save_workflow', { id: 'wf-sales', ir: ir('Blind') })),
      says('Done'),
    ]
    await send('u-dan', { text: 'Save twice' })
    expect(lastAnswers()).toMatchObject([{ isError: true }])
    expect(await graph()).toBe('First')
  })
})

describe('what needs a yes', () => {
  const askDelete = async (user = 'u-dan') => {
    script = [calls(call('delete_workflow', { id: 'wf-sales' })), says('Press Delete')]
    const { chatId } = await send(user, { text: 'Delete it' })
    const [turn] = (await read(user, chatId)).turns
    return { chatId, action: turn!.actions[0]! }
  }
  const exists = async () => (await h.adapter.getWorkflowById('wf-sales')) !== null

  it('waits for the person’s press, and happens once', async () => {
    const { chatId, action } = await askDelete()
    expect(action).toMatchObject({
      kind: 'delete',
      status: 'waiting',
      stale: false,
      facts: { name: 'In sales', versions: 0, runs: 0 },
    })
    expect(await exists()).toBe(true)
    expect((await post('u-ama', `/actions/${action.id}/confirm`)).status).toBe(409)
    expect(await exists()).toBe(true)

    const presses = await Promise.all([
      post('u-dan', `/actions/${action.id}/confirm`),
      post('u-dan', `/actions/${action.id}/confirm`),
    ])
    expect(presses.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await exists()).toBe(false)
    expect((await read('u-dan', chatId)).turns[0]!.actions[0]).toMatchObject({ status: 'done' })

    const [event] = await h.db
      .select()
      .from(h.schema.auditEvents)
      .where(eq(h.schema.auditEvents.event, 'workflow.delete'))
    expect(event).toMatchObject({ actorType: 'user', actorId: 'u-dan', actorName: 'Dan Kim' })
    expect(JSON.stringify(event)).toContain('Assistant')
  })

  it('no longer counts once the workflow changed, or after a no', async () => {
    const first = await askDelete()
    const saved = await h.app.request(
      `/api/workflows/wf-sales/versions?${SALES}`,
      h.as('u-ama', h.json({ ir: ir('Changed since') })),
    )
    expect(saved.status).toBe(201)
    expect((await post('u-dan', `/actions/${first.action.id}/confirm`)).status).toBe(409)
    const second = await askDelete()
    expect((await post('u-dan', `/actions/${second.action.id}/cancel`)).status).toBe(204)
    expect((await post('u-dan', `/actions/${second.action.id}/confirm`)).status).toBe(409)
    expect(await exists()).toBe(true)
  })

  it('names the version that goes out, with the files written since the last save', async () => {
    const at = { createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' }
    await h.db.insert(h.schema.connections).values({
      ...at,
      id: 'c-prod',
      organizationId: 'org-acme',
      createdBy: 'u-ama',
      provider: 'cloudflare',
      name: 'Production',
      credentials: '{}',
    })
    await h.db
      .insert(h.schema.projectConnections)
      .values({ projectId: 'p-101', connectionId: 'c-prod', isDefault: true, ...at })
    const file = { id: 'wf-sales', path: 'lib/tax.ts', source: 'export const TAX = 21\n' }
    script = [
      calls(call('save_workflow', { id: 'wf-sales', ir: ir('Saved') })),
      calls(call('write_project_file', file)),
      calls(call('deploy_workflow', { id: 'wf-sales', connectionId: 'c-prod' })),
      says('Press Deploy'),
    ]
    const { chatId } = await send('u-dan', { text: 'Deploy it' })
    const [action] = (await read('u-dan', chatId)).turns[0]!.actions
    expect(action).toMatchObject({
      kind: 'deploy',
      status: 'waiting',
      facts: { version: 1, account: 'Production' },
    })
    const [stored] = await h.db.select().from(h.schema.assistantActions)
    const { versionId } = JSON.parse(stored!.input) as { versionId: string }
    const version = await h.adapter.getWorkflowVersion('wf-sales', versionId)
    expect(JSON.stringify(version)).toContain('TAX = 21')
  })

  /** The live account named, for a run to be on. */
  const deployTo = async (...accounts: string[]) => {
    const at = { createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' }
    for (const name of accounts) {
      await h.db.insert(h.schema.connections).values({
        ...at,
        id: `c-${name}`,
        organizationId: 'org-acme',
        createdBy: 'u-ama',
        provider: 'cloudflare',
        name,
        credentials: '{}',
      })
      await h.db.insert(h.schema.deployments).values({
        id: `d-${name}`,
        workflowId: 'wf-sales',
        connectionId: `c-${name}`,
        serviceName: 'sales',
        deployedName: 'sales',
        status: 'success',
        createdAt: at.createdAt,
      })
    }
  }

  const askFor = async (name: string, input: Record<string, unknown>) => {
    script = [calls(call(name, input)), says('Press it')]
    const { chatId } = await send('u-dan', { text: 'Do it' })
    return { chatId, actions: (await read('u-dan', chatId)).turns[0]!.actions }
  }

  it('shows what a run is sent and where, with nothing hidden in it', async () => {
    await deployTo('live')
    const { actions } = await askFor('run_workflow', {
      id: 'wf-sales',
      input: { to: 'all\u202ecustomers', amount: 900 },
    })
    expect(actions[0]!.facts).toMatchObject({
      account: 'live',
      input: '{\n  "to": "all\\u202ecustomers",\n  "amount": 900\n}',
    })
    const [stored] = await h.db.select().from(h.schema.assistantActions)
    expect(JSON.parse(stored!.input)).toMatchObject({ account: 'c-live' })
  })

  it('does not ask for a run on an account it can’t name', async () => {
    await deployTo('live', 'staging')
    expect((await askFor('run_workflow', { id: 'wf-sales' })).actions).toEqual([])
    const named = await askFor('run_workflow', { id: 'wf-sales', account: 'c-staging' })
    expect(named.actions[0]!.facts).toMatchObject({ account: 'staging' })
  })

  it.each([
    ['run_workflow', 'input'],
    ['test_workflow', 'payload'],
  ])('is not asked for %s when it would answer a run that waits', async (tool, field) => {
    await deployTo('live')
    await h.app.request(
      `/api/workflows/wf-sales/versions?${SALES}`,
      h.as('u-ama', h.json({ ir: ir('Waits') })),
    )
    const event = { action: 'send-event', instanceId: 'run-1', type: 'approved' }
    const { actions } = await askFor(tool, { id: 'wf-sales', [field]: event })
    expect(actions).toEqual([])
    expect(lastAnswers()).toMatchObject([{ isError: true }])
    expect((await askFor(tool, { id: 'wf-sales', [field]: { a: 1 } })).actions).toHaveLength(1)
  })

  const shareSecret = async (name: string) => {
    const made = await h.app.request(
      `/api/env-vars?${SALES}`,
      h.as('u-ama', h.json({ name, value: SECRET, isSecret: true })),
    )
    expect(made.status).toBe(201)
  }
  const handedOver = async () =>
    JSON.stringify(await h.adapter.getWorkflowById('wf-sales')).includes('global.env')

  it('hands a workflow a shared secret only after the press', async () => {
    await shareSecret('STRIPE_KEY')
    // Whatever the model says was agreed.
    const { actions } = await askFor('use_shared_variables', {
      id: 'wf-sales',
      names: ['STRIPE_KEY'],
      secrets: ['STRIPE_KEY'],
    })
    expect(actions[0]).toMatchObject({
      kind: 'variables',
      facts: { variables: [{ name: 'STRIPE_KEY', secret: true }] },
    })
    expect(await handedOver()).toBe(false)
    const pressed = await post('u-dan', `/actions/${actions[0]!.id}/confirm`)
    expect(await pressed.json()).toMatchObject({ status: 'done' })
    expect(await handedOver()).toBe(true)
  })

  it('hands over a secret typed for the workflow without another press, and only that', async () => {
    await shareSecret('OTHER_KEY')
    script = [
      calls(call('ask_for_secret', { workflowId: 'wf-sales', name: 'STRIPE_KEY' })),
      says('Type it'),
    ]
    const { chatId } = await send('u-dan', { text: 'Charge the card' })
    expect((await read('u-dan', chatId)).turns[0]!.secrets).toEqual([
      {
        name: 'STRIPE_KEY',
        workflowId: 'wf-sales',
        workflowName: 'In sales',
        workspaceId: 'ws-sales',
      },
    ])
    await shareSecret('STRIPE_KEY')
    const hand = (...names: string[]) =>
      calls(call('use_shared_variables', { id: 'wf-sales', names }))
    script = [hand('STRIPE_KEY', 'OTHER_KEY'), hand('STRIPE_KEY'), says('Done')]
    await send('u-dan', { chatId, text: '', note: { kind: 'secret-saved', name: 'STRIPE_KEY' } })
    const { actions } = (await read('u-dan', chatId)).turns[1]!
    expect(actions).toMatchObject([{ kind: 'variables', stale: true }])
    const workflow = JSON.stringify(await h.adapter.getWorkflowById('wf-sales'))
    expect(workflow).toContain('STRIPE_KEY')
    expect(workflow).not.toContain('OTHER_KEY')
  })

  it('publishes a Library item only after the press, as it was when asked', async () => {
    const api = (path: string, init: RequestInit) =>
      h.app.request(`/api/library/items${path}?${SALES}`, h.as('u-ama', init))
    const made = await api('', h.json({ kind: 'module', name: 'Lead scoring' }))
    const { id } = (await made.json()) as { id: string }
    const first = await askFor('publish_library_item', { id })
    expect(first.actions[0]).toMatchObject({
      kind: 'publish',
      workflowId: null,
      facts: { name: 'Lead scoring', publishes: '1.0.0', usedBy: 0 },
    })
    const versions = async () => h.db.select().from(h.schema.libraryVersions)
    expect(await versions()).toEqual([])
    await api(`/${id}/files/src/tax.ts`, h.json({ source: 'export const TAX = 21\n' }, 'PUT'))
    expect((await post('u-dan', `/actions/${first.actions[0]!.id}/confirm`)).status).toBe(409)
    const second = await askFor('publish_library_item', { id })
    const pressed = await post('u-dan', `/actions/${second.actions[0]!.id}/confirm`)
    expect(await pressed.json()).toMatchObject({ status: 'done' })
    expect(await versions()).toHaveLength(1)
  })

  it('no longer counts once the conversation went on', async () => {
    const { chatId, action } = await askDelete()
    script = [says('Sure')]
    await send('u-dan', { text: 'Never mind', chatId })
    expect((await read('u-dan', chatId)).turns[0]!.actions[0]).toMatchObject({
      status: 'cancelled',
    })
    expect((await post('u-dan', `/actions/${action.id}/confirm`)).status).toBe(409)
    expect(await exists()).toBe(true)
  })

  it('is not asked of someone who may not do it, and is checked again at the press', async () => {
    script = [calls(call('delete_workflow', { id: 'wf-sales' })), says('No')]
    const { chatId } = await send('u-eve', { text: 'Delete it' })
    expect((await read('u-eve', chatId)).turns[0]!.actions).toEqual([])

    const { action } = await askDelete()
    await h.db
      .update(h.schema.projectMembers)
      .set({ role: 'member' })
      .where(eq(h.schema.projectMembers.userId, 'u-dan'))
    await h.db.delete(h.schema.projectMembers)
    await h.seed.workspaceGrant('ws-sales', 'u-dan', 'viewer')
    const pressed = await post('u-dan', `/actions/${action.id}/confirm`)
    expect(await pressed.json()).toMatchObject({ status: 'failed' })
    expect(await exists()).toBe(true)
  })

  it('can’t be pressed by the Assistant’s own calls', async () => {
    const { action } = await askDelete()
    const request = new Request(
      `http://localhost/api/assistant/actions/${action.id}/confirm?org=acme`,
      { method: 'POST' },
    )
    assistantCalls.set(request, {
      userId: 'u-dan',
      userName: 'Dan Kim',
      userEmail: 'dan@acme.test',
      organizationId: 'org-acme',
      projectId: 'p-101',
      turnId: null,
    })
    expect((await h.app.fetch(request)).status).toBe(403)
    expect(await exists()).toBe(true)
  })
})

describe('the person’s chats', () => {
  it('are listed with where their workflow is, and found by it, for them alone', async () => {
    script = [says('It sends an email.')]
    const { chatId } = await send('u-dan', { text: 'What is it?', workflowId: 'wf-sales' })
    const get = async (user: string, path: string) =>
      (await h.app.request(`/api/assistant${path}?org=acme`, h.as(user))).json()
    expect(await get('u-dan', '/chats')).toMatchObject({
      data: [
        { id: chatId, workflow: { id: 'wf-sales', project: 'project-101', workspace: 'sales' } },
      ],
    })
    expect(await get('u-dan', `/chats/${chatId}`)).toMatchObject({
      workflow: { id: 'wf-sales', project: 'project-101', workspace: 'sales' },
    })
    expect(await get('u-dan', '/workflows/wf-sales/chat')).toEqual({ off: false, chatId })
    expect(await get('u-ama', '/chats')).toEqual({ data: [], nextCursor: null })
    expect(await get('u-ama', '/workflows/wf-sales/chat')).toEqual({ off: false, chatId: null })
    await h.adapter.assistantSettings.setOff('org-acme', true)
    expect(await get('u-dan', '/workflows/wf-sales/chat')).toEqual({ off: true, chatId })
  })
})

describe('undo', () => {
  const build = async (name: string, hash?: string | null) => {
    script = [
      calls(
        call('save_workflow', {
          id: 'wf-sales',
          ir: ir(name),
          ...(hash && { baseGraphHash: hash }),
        }),
      ),
      says('Saved'),
    ]
    const { chatId } = await send('u-dan', { text: 'Build', workflowId: 'wf-sales' })
    return (await read('u-dan', chatId)).turns[0]!
  }

  it('says what changed, takes it back, and puts it back again', async () => {
    const turn = await build('Three days')
    expect(turn.changes).toMatchObject([{ added: [{ id: 'wait', name: 'Three days' }] }])
    const [kept] = turn.undo
    expect(kept).toMatchObject({ undone: false, current: true })
    expect((await undo('u-ama', kept!.id, true)).status).toBe(404)
    const both = await Promise.all([1, 2].map(() => undo('u-dan', kept!.id, true)))
    expect(both.some((r) => r.status === 200)).toBe(true)
    expect(await graph()).toBeNull()
    expect((await undo('u-dan', kept!.id, false)).status).toBe(200)
    expect(await graph()).toBe('Three days')
    const events = await h.db.select().from(h.schema.auditEvents)
    expect(events.map((e) => e.event)).toEqual(
      expect.arrayContaining(['version.undo', 'version.redo']),
    )
  })

  it('is refused after someone else’s save, by name', async () => {
    const turn = await build('Mine')
    const saved = await h.app.request(
      `/api/workflows/wf-sales/versions?${SALES}`,
      h.as('u-ama', h.json({ ir: ir('Theirs') })),
    )
    expect(saved.ok).toBe(true)
    const res = await undo('u-dan', turn.undo[0]!.id, true)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      error: 'Ama Mensah changed this workflow after your message.',
    })
    expect(await graph()).toBe('Theirs')
  })
})
