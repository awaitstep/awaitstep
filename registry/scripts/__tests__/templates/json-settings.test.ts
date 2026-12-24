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

describe.each(['1.0.0', '1.1.0', '1.1.1'])('the Supabase %s filter', (version) => {
  it.each([
    ['text', JSON.stringify(FILTER)],
    ['an object', FILTER],
  ])('saved as %s, matches the literal value it is sent', async (_saved, filter) => {
    for (const user of [REWRITES_FILTER, 'Ann "AJ" Lee', 'a\\b\nc', 'ann']) {
      const { query } = await send('supabase', version, deleteRows(filter), { user })
      expect(query).toContainEqual(['filter', 'user_id', 'eq', user])
    }
  })

  it('never sends the request without its filter when the run has no user', async () => {
    const sent = send('supabase', version, deleteRows(FILTER), {})
    if (version === '1.1.1') await expect(sent).rejects.toThrow('no value for "user_id"')
    else expect((await sent).query).toContainEqual(['filter', 'user_id', 'eq', null])
  })
})

describe.each(['Select Rows', 'Count Rows', 'Update Rows', 'Delete Rows'])(
  'a Supabase filter on %s',
  (action) => {
    const run = (filter: unknown, payload: Record<string, unknown> = {}) =>
      send('supabase', '1.1.1', { ...deleteRows(filter), action, data: { a: 1 } }, payload)

    it.each([
      ['{}', {}, 'column, op, value'],
      ['a plain key and value', { id: 5 }, 'column, op, value'],
      ['a misspelled column', { colum: 'id', op: 'eq', value: 5 }, 'column'],
      ['an empty column', { column: ' ', op: 'eq', value: 5 }, 'column'],
      ['no op', { column: 'id', value: 5 }, 'op'],
      ['no value', { column: 'id', op: 'eq' }, 'value'],
    ])('stops the step on %s, saved or from a step', async (_what, filter, missing) => {
      const error = new RegExp(`Missing or empty: ${missing}$`)
      await expect(run(filter)).rejects.toThrow(error)
      await expect(run(JSON.stringify(filter))).rejects.toThrow(error)
      await expect(run('{{event.payload.filter}}', { filter })).rejects.toThrow(error)
    })

    it('stops the step on a list, and on an expression that gave nothing', async () => {
      await expect(run([FILTER, FILTER])).rejects.toThrow('not a list')
      await expect(run('{{event.payload.filter}}')).rejects.toThrow('no condition')
      await expect(run('{{event.payload.filter}}', { filter: null })).rejects.toThrow(
        'no condition',
      )
    })

    it('uses a complete filter, also one whose value is 0 or false', async () => {
      for (const value of [0, false, 'ann']) {
        const { query } = await run({ column: 'user_id', op: 'eq', value })
        expect(query).toContainEqual(['filter', 'user_id', 'eq', value])
      }
    })

    it('takes null only with an operator that can compare with it', async () => {
      for (const op of ['is', 'not.is']) {
        const { query } = await run({ column: 'user_id', op, value: null })
        expect(query).toContainEqual(['filter', 'user_id', op, null])
      }
      for (const op of ['eq', 'neq', 'not.eq', 'gte', 'isdistinct']) {
        const filter = { column: 'user_id', op, value: '{{event.payload.user}}' }
        await expect(run(filter)).rejects.toThrow('no value for "user_id"')
      }
    })

    it.each([
      ['limit', '"limit"'],
      [' select ', '"select"'],
      ['notes.offset', 'notes."offset"'],
      ['"limit"', '"limit"'],
      ['user_limit', 'user_limit'],
    ])('names the column %s so the API reads it as a column', async (column, name) => {
      const { query } = await run({ column, op: 'eq', value: 2 })
      expect(query).toContainEqual(['filter', name, 'eq', 2])
    })
  },
)

it.each(['Select Rows', 'Count Rows'])(
  'reads the whole table on %s with no filter',
  async (action) => {
    for (const setting of [{ filter: '' }, {}]) {
      const data = { action, supabaseUrl: 'https://notes.supabase.co', table: 'notes', ...setting }
      const { query } = await send('supabase', '1.1.1', data, {})
      expect(query.map(([name]) => name)).not.toContain('filter')
    }
  },
)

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
