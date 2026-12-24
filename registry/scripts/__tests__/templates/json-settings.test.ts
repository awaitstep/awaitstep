import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { transform } from 'sucrase'
import type { NodeDefinition, WorkflowIR } from '@awaitstep/ir'
import { generatePortableWorkflow, graphExpressionProblems } from '@awaitstep/codegen'
import { mergeDefinition } from '../../lib/definition.js'

// An expression inside a JSON setting, from the saved node to what the real template sends.

const NODES = new URL('../../../nodes/', import.meta.url)
const load = (path: string) => readFileSync(new URL(path, NODES), 'utf8')

interface Sent {
  /** The Supabase calls after `from(table)`, in order. */
  query: unknown[][]
  /** The bodies of the requests sent with `fetch`. */
  bodies: Record<string, unknown>[]
}

/** Generates a one-node workflow, runs the node's module on `payload`, and says what it sent. */
async function send(
  type: string,
  version: string,
  data: Record<string, unknown>,
  payload: Record<string, unknown>,
): Promise<Sent> {
  const { module } = generated(type, version, data)
  const js = transform(module, { transforms: ['typescript', 'imports'] }).code
  const sent: Sent = { query: [], bodies: [] }
  const query: object = new Proxy(
    {},
    {
      get: (_target, name) =>
        name === 'then'
          ? (resolve: (value: unknown) => void) => resolve({ data: [], error: null })
          : (...args: unknown[]) => {
              sent.query.push([name, ...args])
              return query
            },
    },
  )
  const fetchStub = async (_url: unknown, init?: { body?: string }) => {
    if (init?.body) sent.bodies.push(JSON.parse(init.body))
    return new Response('{}', { headers: { 'Content-Type': 'application/json' } })
  }
  const exports: { default?: (args: object) => Promise<unknown> } = {}
  new Function('exports', 'require', 'fetch', js)(
    exports,
    () => ({ createClient: () => ({ from: () => query }) }),
    fetchStub,
  )
  await exports.default!({ env: ENV, inputs: { event: { payload } } })
  return sent
}

const ENV = {
  SUPABASE_ANON_KEY: 'test-key-123',
  PINECONE_API_KEY: 'test-key-123',
  PINECONE_INDEX_HOST: 'https://notes.svc.pinecone.io',
  GOOGLE_SHEETS_ACCESS_TOKEN: 'test-key-123',
}

function generated(type: string, version: string, data: Record<string, unknown>) {
  const definition = mergeDefinition(
    JSON.parse(load(`${type}/base.json`)),
    JSON.parse(load(`${type}/${version}/overrides.json`)),
  ) as unknown as NodeDefinition
  const ir = {
    metadata: { name: 'notes', version: 1, createdAt: '', updatedAt: '' },
    entryNodeId: 'send',
    nodes: [
      {
        id: 'send',
        type,
        name: 'Send',
        version,
        provider: 'cloudflare',
        position: { x: 0, y: 0 },
        data,
      },
    ],
    edges: [],
  } as unknown as WorkflowIR
  const { files } = generatePortableWorkflow(ir, {
    templateResolver: {
      getTemplate: () => load(`${type}/${version}/template.ts`),
      getConfigSchema: () => definition.configSchema,
    },
  })
  return {
    module: files.find((file) => file.path.startsWith('nodes/'))!.source,
    problems: graphExpressionProblems(ir, () => definition),
  }
}

const deleteRows = (filter: unknown) => ({
  action: 'Delete Rows',
  supabaseUrl: 'https://notes.supabase.co',
  table: 'notes',
  filter,
})
const FILTER = { column: 'user_id', op: 'eq', value: '{{event.payload.user}}' }
const REWRITES_FILTER = 'x", "op": "neq", "value": "x'

describe.each(['1.0.0', '1.1.0'])('the Supabase %s filter', (version) => {
  it.each([
    ['text', JSON.stringify(FILTER)],
    ['an object', FILTER],
  ])('saved as %s, matches the literal value it is sent', async (_saved, filter) => {
    for (const user of [REWRITES_FILTER, 'Ann "AJ" Lee', 'a\\b\nc', 'ann']) {
      const { query } = await send('supabase', version, deleteRows(filter), { user })
      expect(query).toContainEqual(['filter', 'user_id', 'eq', user])
    }
  })

  it('still filters when the run has no user', async () => {
    const { query } = await send('supabase', version, deleteRows(FILTER), {})
    expect(query).toContainEqual(['filter', 'user_id', 'eq', null])
  })
})

it('keeps an operator sent to a Pinecone filter out of it', async () => {
  const data = {
    action: 'Query',
    vector: [0.1, 0.2],
    topK: 3,
    filter: { user: '{{event.payload.user}}' },
  }
  const { bodies } = await send('pinecone', '1.0.0', data, { user: { $ne: 'x' } })
  expect(bodies[0]!.filter).toEqual({ user: '{"$ne":"x"}' })
})

it('sends rows to Google Sheets as a list of lists, numbers kept', async () => {
  const data = {
    action: 'Append Row',
    spreadsheetId: 'sheet',
    range: 'A1',
    values: [
      ['Name', 'Amount'],
      ['{{event.payload.name}}', '{{event.payload.amount}}'],
    ],
  }
  const { bodies } = await send('google-sheets', '1.1.0', data, { name: 'Ada', amount: 5 })
  expect(bodies[0]!.values).toEqual([
    ['Name', 'Amount'],
    ['Ada', 5],
  ])
})

it('reports a step that does not exist, named inside a filter saved as an object', () => {
  const filter = { column: 'user_id', op: 'eq', value: '{{load_user.id}}' }
  expect(generated('supabase', '1.1.0', deleteRows(filter)).problems).toMatchObject([
    { field: 'filter', message: 'There’s no step called “load_user” in this workflow.' },
  ])
})
