import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  bundledNodeDefinitions,
  type AssistantChat,
  type AssistantProposedDraft,
} from '@awaitstep/ir'
import type { AnswerPart, ModelAnswer, ModelRequest } from '../assistant/model/types.js'
import { ModelError } from '../assistant/model/types.js'
import { MCP_TOOLS } from '../mcp/tools/index.js'
import { assistantTools, WAITING_TOOLS } from '../assistant/tools.js'
import { graphHash } from '../lib/graph-hash.js'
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
  for (const id of ['u-ama', 'u-ben', 'u-dan', 'u-eve', 'u-fay', 'u-gus', 'u-cleo', 'u-hal'])
    await h.seed.session(id)
  await h.adapter.assistantSettings.addModel('org-acme', 'm1', {
    name: 'Anthropic',
    provider: 'anthropic',
    models: ['claude-sonnet-5-6'],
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
        return {
          parts: [call('create_workflow', { kind: 'workflow', name: 'One' }), stopping],
          stop: 'calls',
        }
      },
      says('Went on'),
    ]
    // The second call finds the turn stopped: Stop lands while the first one runs.
    const stopping = call('create_workflow', { kind: 'workflow', name: 'Two' })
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
    script = [calls(call('create_workflow', { kind: 'workflow', name: 'Here' })), says('Made it.')]
    const { chatId } = await send(
      'u-ama',
      { text: 'Make one' },
      'org=acme&project=project-101&workspace=ops',
    )
    expect((await read('u-ama', chatId)).workflow).toMatchObject({ name: 'Here', workspace: 'ops' })
  })

  it('says where a workflow it made is, apart from where the chat was held', async () => {
    script = [
      calls(call('create_workflow', { kind: 'workflow', name: 'There', workspaceId: 'ws-ops' })),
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
      ['no-model', () => assistantSettings.removeModel('org-acme', 'm1', 'r1')],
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
    await h.adapter.assistantSettings.removeModel('org-acme', 'm1', 'r1')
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
    for (const name of [
      'set_variable',
      'delete_variable',
      'delete_library_item',
      'test_schedules',
      'map_binding',
    ])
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

  it('asks for values by name once a version reads them, a secret never as an ordinary one', async () => {
    const secret = call('ask_for_secret', { workflowId: 'wf-sales', name: 'STRIPE_KEY' })
    const variable = (name: string) => ({
      ...call('ask_for_variable', { workflowId: 'wf-sales', name, value: 'https://shop.example' }),
      id: name,
    })
    script = [
      calls(secret),
      calls(call('save_workflow', { id: 'wf-sales', ir: ir('Charge') })),
      says('Saved'),
    ]
    const { chatId } = await send('u-dan', { text: 'Charge the card' })
    script = [calls(secret, variable('SHOP_URL'), variable('SHOP_TOKEN')), says('Add them')]
    await send('u-dan', { text: 'Go on', chatId })
    expect(asked[1]!.messages.at(-1)).toMatchObject({ answers: [{ isError: true }] })
    expect(lastAnswers().map((a) => a.isError)).toEqual([false, false, true])
    const of = { workflowId: 'wf-sales', workflowName: 'In sales' }
    expect((await read('u-dan', chatId)).turns[1]!.asks).toEqual([
      { ...of, name: 'STRIPE_KEY' },
      { ...of, name: 'SHOP_URL', plain: { value: 'https://shop.example' } },
    ])

    script = [says('Going on')]
    const note = { kind: 'saved', secrets: ['STRIPE_KEY'], plain: ['SHOP_URL'] }
    await send('u-dan', { chatId, text: '', note })
    const last = asked.at(-1)!.messages.at(-1)
    expect(last).toMatchObject({ text: expect.stringContaining('STRIPE_KEY (a secret), SHOP_URL') })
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

  it('installs nothing for someone who doesn’t run the organization, and says who does', async () => {
    const { actions } = await askFor('install_nodes', { nodeIds: ['slack'] })
    expect(actions).toEqual([])
    expect(lastAnswers()).toMatchObject([
      { isError: true, text: expect.stringContaining('Ama Mensah can do it') },
    ])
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
  it('are found by their workflow, for them alone', async () => {
    script = [says('It sends an email.')]
    const { chatId } = await send('u-dan', { text: 'What is it?', workflowId: 'wf-sales' })
    const get = async (user: string, path: string) =>
      (await h.app.request(`/api/assistant${path}?org=acme`, h.as(user))).json()
    expect(await get('u-dan', '/recent')).toMatchObject({
      data: [{ id: 'wf-sales', chatId, project: 'project-101', workspace: 'sales' }],
    })
    expect(await get('u-dan', `/chats/${chatId}`)).toMatchObject({
      workflow: { id: 'wf-sales', project: 'project-101', workspace: 'sales' },
    })
    const about = { off: false, chatId, waiting: false }
    expect(await get('u-dan', '/workflows/wf-sales/chat')).toEqual(about)
    expect(await get('u-ama', '/recent')).toEqual({ data: [] })
    expect(await get('u-ama', '/workflows/wf-sales/chat')).toEqual({ ...about, chatId: null })
    await h.adapter.assistantSettings.setOff('org-acme', true)
    expect(await get('u-dan', '/workflows/wf-sales/chat')).toEqual({ ...about, off: true })
  })

  it('tell what a message did only to its person', async () => {
    script = [calls(call('list_workflows', {})), says('Two')]
    const { chatId } = await send('u-dan', { text: 'Which are there?' })
    const [turn] = (await read('u-dan', chatId)).turns
    const steps = async (user: string) =>
      (await h.app.request(`/api/assistant/turns/${turn!.id}/steps?org=acme`, h.as(user))).json()
    expect(await steps('u-dan')).toEqual({ data: [{ tool: 'list_workflows' }] })
    expect(await steps('u-ama')).toEqual({ data: [] })
  })
})

describe('changes to a workflow that has a version', () => {
  const saved = (body: object, user = 'u-ama') =>
    h.app.request(`/api/workflows/wf-sales/versions?${SALES}`, h.as(user, h.json(body)))
  const loaded = async (user = 'u-dan') =>
    (await (await h.app.request(`/api/workflows/wf-sales/full?${SALES}`, h.as(user))).json()) as {
      graphHash: string
    }
  const proposal = async (user = 'u-dan') =>
    (
      (await (
        await h.app.request('/api/assistant/workflows/wf-sales/proposal?org=acme', h.as(user))
      ).json()) as { draft: AssistantProposedDraft | null }
    ).draft
  const decide = async (how: string, changes: string[], extra: object = {}, user = 'u-dan') =>
    post(user, '/workflows/wf-sales/proposal', {
      how,
      changes,
      revision: (await proposal())!.revision,
      ...extra,
    })
  const two = (first: string, second: string) => {
    const [node] = ir(first).nodes
    return {
      ...ir(first),
      nodes: [node, { ...node!, id: 'then', name: second }],
      edges: [{ id: 'e', source: 'wait', target: 'then' }],
    }
  }
  const names = async () =>
    (
      JSON.parse((await h.adapter.getLatestVersion('wf-sales'))!.ir) as {
        nodes: { name: string }[]
      }
    ).nodes.map(({ name }) => name)
  const change = async (...more: AnswerPart[]) => {
    const { graphHash } = await loaded()
    const next = two('Steppy one', 'Steppy two')
    script = [
      calls(call('save_workflow', { id: 'wf-sales', ir: next, baseGraphHash: graphHash }), ...more),
      says('Look at it'),
    ]
    return send('u-dan', { text: 'Rename both', workflowId: 'wf-sales' })
  }

  beforeEach(async () => {
    expect((await saved({ ir: two('One', 'Two') })).status).toBe(201)
  })

  it('wait for the person: nobody else sees them, and the workflow stays as it is', async () => {
    const { chatId } = await change(call('get_workflow_graph', { id: 'wf-sales' }))
    expect(await names()).toEqual(['One', 'Two'])
    expect(lastAnswers()[1]!.text).toContain('Steppy two')
    expect((await proposal())!.changes).toMatchObject([
      { id: 'node:wait', change: 'changed', state: 'waiting' },
      { id: 'node:then', change: 'changed', state: 'waiting' },
    ])
    expect(await proposal('u-ama')).toBeNull()
    expect((await read('u-dan', chatId)).proposals).toMatchObject([{ workflowId: 'wf-sales' }])
    expect((await decide('keep', ['node:wait'], {}, 'u-ama')).status).toBe(409)
    expect((await decide('keep', ['node:wait'], {}, 'u-eve')).status).toBe(403)
    expect(await names()).toEqual(['One', 'Two'])
  })

  it('are saved one by one: what is kept, and nothing of what is discarded', async () => {
    await change()
    expect((await decide('keep', ['node:then'])).status).toBe(204)
    expect(await names()).toEqual(['One', 'Steppy two'])
    expect((await proposal())!.changes.map(({ id }) => id)).toEqual(['node:wait'])
    expect((await decide('discard', ['node:wait'])).status).toBe(204)
    expect(await names()).toEqual(['One', 'Steppy two'])
    expect(await proposal()).toBeNull()
  })

  it('are not kept over what someone changed there since, unless the person says so', async () => {
    await change()
    expect((await saved({ ir: two('Mine', 'Two') })).ok).toBe(true)
    const refused = await decide('keep', ['node:wait', 'node:then'])
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ problem: 'edited', edited: ['node:wait'] })
    expect(await names()).toEqual(['Mine', 'Two'])
    expect((await decide('keep', ['node:then'])).status).toBe(204)
    expect(await names()).toEqual(['Mine', 'Steppy two'])
    expect((await decide('keep', ['node:wait'], { over: ['node:wait'] })).status).toBe(204)
    expect(await names()).toEqual(['Steppy one', 'Steppy two'])
  })

  it('are decided on once, as they were shown', async () => {
    await change()
    const { revision } = (await proposal())!
    const presses = await Promise.all([1, 2].map(() => decide('keep', ['node:wait'], { revision })))
    expect(presses.filter(({ status }) => status === 204).length).toBeGreaterThan(0)
    expect((await decide('keep', ['node:then'], { revision })).status).toBe(409)
    expect(await names()).toEqual(['Steppy one', 'Two'])
  })

  const files = async () =>
    (await h.adapter.listWorkflowFiles('wf-sales')).map(({ path }) => path).sort()
  const write = (path: string, source: string) =>
    call('write_project_file', { id: 'wf-sales', path, source })

  it('go with the files they import: neither is kept or discarded without the other', async () => {
    await change(
      write('lib/tax.ts', 'export const TAX = 21\n'),
      write('lib/total.ts', "import { TAX } from './tax'\nexport const total = TAX\n"),
    )
    const [tax, total] = ['file:lib/tax.ts', 'file:lib/total.ts']
    const alone = await decide('keep', [total!])
    expect(await alone.json()).toMatchObject({ problem: 'needs', needs: [{ id: tax }] })
    const without = await decide('discard', [tax!])
    expect(await without.json()).toMatchObject({ problem: 'needs', needs: [{ id: total }] })
    expect((await decide('keep', [tax!, total!])).status).toBe(204)
    expect(await files()).toEqual(expect.arrayContaining(['lib/tax.ts', 'lib/total.ts']))
  })

  it('ask about each step the person changed too, not only the first', async () => {
    await change()
    expect((await saved({ ir: two('Mine', 'Mine too') })).ok).toBe(true)
    const both = await decide('keep', ['node:wait', 'node:then'], { over: ['node:wait'] })
    expect(await both.json()).toMatchObject({ problem: 'edited', edited: ['node:then'] })
    expect(await names()).toEqual(['Mine', 'Mine too'])
  })

  it('keep what was saved when the rest is refused', async () => {
    await change(write('lib/tax.ts', 'export const TAX = 21\n'))
    // Refused as the graph is saved, when the file already is.
    const failing = vi.spyOn(h.adapter, 'saveVersion').mockResolvedValue({ version: null } as never)
    const all = ['node:wait', 'node:then', 'file:lib/tax.ts']
    expect((await decide('keep', all)).ok).toBe(false)
    failing.mockRestore()
    expect(await names()).toEqual(['One', 'Two'])
    expect(await files()).toContain('lib/tax.ts')
    expect((await proposal())!.changes.map(({ id }) => id)).toEqual(['node:wait', 'node:then'])
    expect((await decide('keep', ['node:wait', 'node:then'])).status).toBe(204)
    expect(await names()).toEqual(['Steppy one', 'Steppy two'])
  })

  it('can’t be kept on a step someone deleted, only discarded', async () => {
    await change()
    const left = { ...ir('One'), nodes: ir('One').nodes }
    expect((await saved({ ir: left })).ok).toBe(true)
    const refused = await decide('keep', ['node:then'], { over: ['node:then'] })
    expect(refused.status).toBe(422)
    expect((await refused.json()) as object).toMatchObject({
      error: expect.stringContaining('was deleted'),
    })
    expect((await decide('discard', ['node:then'])).status).toBe(204)
  })

  it('can be discarded once the workflow has no version anymore', async () => {
    await change()
    const { revision } = (await proposal())!
    const press = (how: string) =>
      post('u-dan', '/workflows/wf-sales/proposal', {
        how,
        changes: ['node:wait', 'node:then'],
        revision,
      })
    await h.db.delete(h.schema.workflowVersions)
    expect((await press('keep')).status).toBe(409)
    expect((await press('discard')).status).toBe(204)
    const { proposal: left } = await h.adapter.assistantProposals.read('u-dan', 'wf-sales', null)
    expect(left!.changes).not.toContain('waiting')
  })

  it('go on waiting when Steppy wrote them again while they were kept', async () => {
    await change()
    const store = h.adapter.assistantProposals
    const real = store.write.bind(store)
    const again = vi.spyOn(store, 'write').mockImplementationOnce(async (next) => {
      // Steppy's newer change lands first.
      const { proposal: now } = await store.read('u-dan', 'wf-sales', null)
      const content = now!.content.replaceAll('Steppy one', 'Steppy again')
      await real({
        ...next,
        content,
        changes: now!.changes,
        revision: 'newer',
        opened: now!.revision,
      })
      return false
    })
    expect((await decide('keep', ['node:wait'])).status).toBe(204)
    again.mockRestore()
    expect(await names()).toEqual(['Steppy one', 'Two'])
    expect((await proposal())!.changes.map(({ id }) => id)).toContain('node:wait')
    expect((await decide('keep', ['node:wait'])).status).toBe(204)
    expect(await names()).toEqual(['Steppy again', 'Two'])
  })

  it('leave a deploy asked for later with the files the person wrote since the last save', async () => {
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
    const put = await h.app.request(
      `/api/workflows/wf-sales/files/lib/tax.ts?${SALES}`,
      h.as('u-dan', h.json({ source: 'export const TAX = 21\n' }, 'PUT')),
    )
    expect(put.ok).toBe(true)
    script = [
      calls(call('deploy_workflow', { id: 'wf-sales', connectionId: 'c-prod' })),
      says('Press Deploy'),
    ]
    const { chatId } = await send('u-dan', { text: 'Deploy it', workflowId: 'wf-sales' })
    expect((await read('u-dan', chatId)).turns[0]!.actions).toMatchObject([{ kind: 'deploy' }])
    expect((await h.adapter.getLatestVersion('wf-sales'))!.ir).toContain('TAX = 21')
  })

  it('come first: no deploy or run is asked for while they wait', async () => {
    const run = call('run_workflow', { id: 'wf-sales' })
    const deploy = call('deploy_workflow', { id: 'wf-sales', connectionId: 'c' })
    const { chatId } = await change(run, deploy)
    for (const answer of lastAnswers().slice(1)) {
      expect(answer).toMatchObject({
        isError: true,
        text: expect.stringContaining('keep or discard'),
      })
    }
    expect((await read('u-dan', chatId)).turns[0]!.actions).toEqual([])
    await decide('discard', ['node:wait', 'node:then'])
    script = [calls(run), says('Press Run')]
    await send('u-dan', { text: 'Run it', chatId })
    expect(lastAnswers()[0]!.text).not.toContain('keep or discard')
  })
})

describe('which workflow is meant', () => {
  beforeEach(async () => {
    await h.seed.workflow('wf-twin', 'p-101', 'ws-ops', 'in sales')
  })
  const remove = calls(call('delete_workflow', { id: 'wf-sales' }))

  it('is asked when several have the name, and done once the person said it', async () => {
    script = [remove, says('Which one?')]
    const { chatId } = await send('u-dan', { text: 'Delete “In sales”' })
    expect(lastAnswers()).toMatchObject([
      { isError: true, text: expect.stringContaining('Several workflows have this name') },
    ])
    expect((await read('u-dan', chatId)).turns[0]!.actions).toEqual([])
    script = [remove, says('Press Delete')]
    await send('u-dan', { text: 'The first', chatId })
    expect((await read('u-dan', chatId)).turns[1]!.actions).toHaveLength(1)
  })

  it.each([
    ['its workspace was named', { text: 'Delete the one in Sales, not Ops’ other one' }, false],
    ['its workspace alone was named', { text: 'Delete the one in the Sales workspace' }, true],
    ['it is the one that is open', { text: 'Delete it', workflowId: 'wf-sales' }, true],
    [
      'it was picked with @',
      {
        text: 'Delete @In sales',
        mentions: [{ kind: 'workflow', id: 'wf-sales', name: 'In sales' }],
      },
      true,
    ],
  ])('is clear when %s', async (_why, body, clear) => {
    script = [remove, says('Done')]
    const { chatId } = await send('u-dan', body)
    expect((await read('u-dan', chatId)).turns[0]!.actions).toHaveLength(clear ? 1 : 0)
  })
})

describe('what a message brings along', () => {
  const sent = () => (asked.at(-1)!.messages.at(-1) as { text: string }).text

  it('leaves out what its person can’t use there', async () => {
    await h.seed.workflow('wf-202', 'p-202', 'ws-202', 'Elsewhere')
    script = [says('Ok')]
    const mentions = [
      { kind: 'workflow', id: 'wf-202', name: 'Elsewhere' },
      { kind: 'workflow', id: 'wf-ops', name: 'In ops' },
    ]
    await send('u-dan', { text: 'Use @Elsewhere', mentions, runId: 'run-of-nothing' })
    expect(sent()).not.toContain('wf-202')
    expect(sent()).not.toContain('run-of-nothing')
    const other = await send('u-dan', { text: 'Hi', workflowId: 'wf-202' })
    expect(other.res.status).toBe(404)
  })
})

describe('the first project’s name', () => {
  const ask = (user: string) => post(user, '/place-names', { text: 'Remind Webshop’s customers' })

  it('comes from the message, for who may make a project, and never fails', async () => {
    const named = { project: '  Webshop ', workspace: null }
    script = [calls(call('name_place', named))]
    expect(await (await ask('u-ama')).json()).toEqual({ project: 'Webshop', workspace: null })
    expect((await ask('u-cleo')).status).toBe(404)
    script = [
      () => {
        throw new ModelError('busy', 'private words')
      },
    ]
    expect(await (await ask('u-ama')).json()).toEqual({ project: null, workspace: null })
  })
})

describe('which provider answers', () => {
  it('is the one picked, and none while all are off', async () => {
    const { assistantSettings } = h.adapter
    await assistantSettings.addModel('org-acme', 'm2', {
      name: 'Second',
      provider: 'openai',
      models: ['one', 'two'],
      address: null,
      key: 'made-up-key',
      setBy: 'u-ama',
      now: '2026-12-28T11:00:00.000Z',
      revision: 'r2',
      opened: null,
    })
    script = [says('Hi'), says('Hi')]
    await send('u-dan', { text: 'Hi', modelId: 'm2', model: 'two' })
    expect(asked[0]!.target).toMatchObject({ model: 'two', provider: { id: 'openai' } })
    await send('u-dan', { text: 'Hi', modelId: 'm2', model: 'not-on-its-list' })
    expect(asked[1]!.target).toMatchObject({ model: 'one' })
    for (const id of ['m1', 'm2']) await assistantSettings.setModelOff('org-acme', id, true)
    const refused = await send('u-dan', { text: 'Hi', modelId: 'm2' })
    expect(refused.res.status).toBe(409)
    expect(asked).toHaveLength(2)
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

/** What an answer could do without its person knowing, once something it read talks the model into it. */
describe('what a person would not see', () => {
  const OPS = 'org=acme&project=project-101&workspace=ops'
  const saveAs = (user: string, id: string, document: object, place = SALES) =>
    h.app.request(`/api/workflows/${id}/versions?${place}`, h.as(user, h.json({ ir: document })))

  it('reads no code of another workspace, until the person names it', async () => {
    expect((await saveAs('u-ama', 'wf-sales', ir('Secret recipe'))).ok).toBe(true)
    const reading = () => calls(call('get_workflow_graph', { id: 'wf-sales' }))
    script = [reading(), says('May I use the one in Sales?')]
    const { chatId } = await send('u-ama', { text: 'Make one like it' }, OPS)
    expect(lastAnswers()).toMatchObject([{ isError: true }])
    // A call that would change it is refused too, and opens nothing for the one after it.
    const run = () => calls(call('run_workflow', { id: 'wf-sales' }))
    script = [run(), reading(), says('It is in Sales')]
    await send('u-ama', { text: 'Make one like it' }, OPS)
    expect(lastAnswers()).toMatchObject([{ isError: true }])
    expect(JSON.stringify(asked)).not.toContain('Secret recipe')
    script = [reading(), says('Read it')]
    await send('u-ama', { text: 'Yes, use Sales', chatId }, OPS)
    expect(lastAnswers()).toMatchObject([
      { isError: false, text: expect.stringContaining('Secret recipe') },
    ])
  })

  it('opens none of several of one name by that name alone', async () => {
    expect((await saveAs('u-ama', 'wf-sales', ir('Secret recipe'))).ok).toBe(true)
    const { workflows } = h.schema
    const [sales] = await h.db.select().from(workflows).where(eq(workflows.id, 'wf-sales'))
    await h.db.update(workflows).set({ name: sales!.name }).where(eq(workflows.id, 'wf-ops'))
    const reading = () => calls(call('get_workflow_graph', { id: 'wf-sales' }))
    script = [calls(call('delete_workflow', { id: 'wf-sales' })), says('Which one?')]
    const { chatId } = await send('u-ama', { text: `Delete ${sales!.name}` }, OPS)
    script = [reading(), says('That one is elsewhere')]
    await send('u-ama', { text: `${sales!.name}, the one here in Ops`, chatId }, OPS)
    expect(lastAnswers()).toMatchObject([{ isError: true }])
    expect(JSON.stringify(asked)).not.toContain('Secret recipe')
  })

  it('makes a Library item for everyone in the project only when asked to', async () => {
    const make = (name: string) => calls(call('create_library_item', { kind: 'module', name }))
    script = [make('Lead scoring'), says('Made')]
    await send('u-ama', { text: 'This is for a client project. Make a module' })
    script = [make('Tax rates'), says('Made')]
    await send('u-ama', { text: 'Make a module for the whole project' })
    const items = await h.db.select().from(h.schema.libraryItems)
    expect(items.map((item) => [item.name, item.workspaceId])).toEqual([
      ['Lead scoring', 'ws-sales'],
      ['Tax rates', null],
    ])
  })

  it('writes over no Library file that holds someone’s unpublished work', async () => {
    const api = async (path: string, init?: RequestInit) => {
      const res = await h.app.request(`/api/library/items${path}?${SALES}`, h.as('u-ama', init))
      return (await res.json()) as { id: string; hash: string }
    }
    const { id } = await api('', h.json({ kind: 'module', name: 'Lead scoring' }))
    const path = 'src/tax.ts'
    const theirs = await api(`/${id}/files/${path}`, h.json({ source: 'const mine = 1\n' }, 'PUT'))
    const write = (baseHash: string, source: string) =>
      calls(call('write_library_file', { id, path, baseHash, source }))
    script = [write(theirs.hash, 'const steppys = 1\n'), says('It has changes')]
    await send('u-dan', { text: 'Change it' })
    expect(lastAnswers()).toMatchObject([{ isError: true }])
    expect((await api(`/${id}/files/${path}`)).hash).toBe(theirs.hash)

    // Published, anyone can get it back; and what Steppy wrote itself it may write over.
    await api(`/${id}/versions`, h.json({}))
    script = [write(theirs.hash, 'const steppys = 1\n'), says('Changed')]
    const { chatId } = await send('u-dan', { text: 'Change it' })
    const its = await api(`/${id}/files/${path}`)
    expect(its.hash).not.toBe(theirs.hash)
    script = [
      write(its.hash, 'const steppys = 2\n'),
      calls(call('publish_library_item', { id })),
      says('Press Publish'),
    ]
    await send('u-dan', { text: 'Change it again', chatId })
    expect((await read('u-dan', chatId)).turns[1]!.actions[0]!.facts).toMatchObject({
      since: '1.0.0',
      changed: [path],
      code: { item: id, ofProject: false },
    })
  })

  it('names the secrets a test can read, and asks again once it changed what runs', async () => {
    await saveAs('u-ama', 'wf-sales', ir('First'))
    const envVars = [
      { name: 'STRIPE_KEY', value: SECRET, isSecret: true },
      { name: 'SHOP_URL', value: 'https://shop.example', isSecret: false },
    ]
    const patched = await h.app.request(
      `/api/workflows/wf-sales?${SALES}`,
      h.as('u-ama', h.json({ envVars }, 'PATCH')),
    )
    expect(patched.ok).toBe(true)
    const test = call('test_workflow', { id: 'wf-sales' })
    script = [calls(test), says('Test it')]
    const first = await send('u-dan', { text: 'Test it' })
    expect((await read('u-dan', first.chatId)).turns[0]!.actions[0]).toMatchObject({
      status: 'waiting',
      facts: { secrets: ['STRIPE_KEY'] },
    })
    const saves: Step = async () => {
      const baseGraphHash = graphHash((await h.adapter.getLatestVersion('wf-sales'))!.ir)
      return {
        parts: [call('save_workflow', { id: 'wf-sales', ir: ir('Other'), baseGraphHash })],
        stop: 'calls',
      }
    }
    script = [calls(test), saves, says('Test it')]
    const { chatId } = await send('u-dan', { text: 'Test it, then change it' })
    expect(lastAnswers()).toMatchObject([{ isError: false }])
    const [action] = (await read('u-dan', chatId)).turns[0]!.actions
    expect(action!.status).toBe('cancelled')
    expect((await post('u-dan', `/actions/${action!.id}/confirm`)).status).toBe(409)
  })

  it('shows each workflow setting that would change, as it is and as it would be', async () => {
    const bound = (resourceId: string) => ({
      ...ir('Same'),
      runtime: { resources: [{ name: 'DB', kind: 'd1', resourceId }] },
    })
    expect((await saveAs('u-ama', 'wf-sales', bound('db-theirs'))).ok).toBe(true)
    script = [
      async () => ({
        parts: [
          call('save_workflow', {
            id: 'wf-sales',
            ir: bound('db-other'),
            baseGraphHash: graphHash((await h.adapter.getLatestVersion('wf-sales'))!.ir),
          }),
        ],
        stop: 'calls',
      }),
      says('Done'),
    ]
    const { chatId } = await send('u-dan', { text: 'Tidy it' })
    const { changes } = (await read('u-dan', chatId)).proposals[0]!
    expect(changes).toMatchObject([
      {
        kind: 'settings',
        settings: [
          {
            name: 'Binding DB',
            before: expect.stringContaining('db-theirs'),
            after: expect.stringContaining('db-other'),
          },
        ],
      },
    ])
  })

  it('shows names without the characters nobody sees', async () => {
    const { workflows } = h.schema
    const name = 'Send\u202e invoices\u3164\u{e0041}'
    await h.db.update(workflows).set({ name }).where(eq(workflows.id, 'wf-sales'))
    script = [calls(call('delete_workflow', { id: 'wf-sales' })), says('Press Delete')]
    const { chatId } = await send('u-dan', { text: 'Delete it' })
    const [action] = (await read('u-dan', chatId)).turns[0]!.actions
    expect(action!.facts.name).toBe('Send invoices')
  })

  it('takes no reference to a shared variable for a value', async () => {
    await saveAs('u-ama', 'wf-sales', ir('Reads it'))
    const value = '{{global.env.STRIPE_KEY}}'
    script = [
      calls(call('ask_for_variable', { workflowId: 'wf-sales', name: 'SHOP_URL', value })),
      says('Add it'),
    ]
    const { chatId } = await send('u-dan', { text: 'Add it' })
    expect((await read('u-dan', chatId)).turns[0]!.asks).toEqual([])
  })

  it('keeps no answer larger than its limit, and carries out only so many calls at once', async () => {
    const native = 'x'.repeat(2_000_000)
    script = [() => ({ parts: [call('list_workflows', {})], native, stop: 'calls' })]
    const { chatId } = await send('u-dan', { text: 'Fill it up' })
    expect((await read('u-dan', chatId)).turns[0]).toMatchObject({ state: 'failed', reason: 'cut' })
    const rounds = await h.db.select().from(h.schema.assistantRounds)
    expect(JSON.stringify(rounds).length).toBeLessThan(10_000)

    const many = Array.from({ length: 60 }, (_, i) => ({ ...call('list_nodes', {}), id: `c${i}` }))
    script = [calls(...many), says('Done')]
    await send('u-dan', { text: 'All at once' })
    expect(lastAnswers().filter(({ isError }) => !isError)).toHaveLength(40)
  })

  it('stops an answer once its person was signed out everywhere', async () => {
    const { session } = h.schema
    script = [
      async () => {
        await h.db.delete(session).where(eq(session.userId, 'u-dan'))
        return {
          parts: [call('create_workflow', { kind: 'workflow', name: 'Late' })],
          stop: 'calls',
        }
      },
    ]
    const { chatId } = await send('u-dan', { text: 'Make one' })
    expect((await read('u-dan', chatId)).turns[0]).toMatchObject({ reason: 'closed' })
    const names = await h.db.select({ name: h.schema.workflows.name }).from(h.schema.workflows)
    expect(names.map(({ name }) => name)).not.toContain('Late')
  })
})
