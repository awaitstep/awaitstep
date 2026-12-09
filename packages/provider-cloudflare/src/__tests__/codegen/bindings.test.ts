import { describe, it, expect } from 'vitest'
import {
  detectBindings,
  selfFedQueues,
  validateSubWorkflowBindings,
  deriveQueueName,
  toCFQueueName,
  validateBindingDeclarations,
  validateSubScriptBindings,
} from '../../codegen/bindings.js'
import { workerNameToBinding } from '../../codegen/generators/sub-script.js'
import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'

describe('deriveQueueName', () => {
  it.each([
    ['QUEUE_EMAILS', 'emails'],
    ['QUEUE', 'queue'],
    ['Queue_emails', 'emails'],
    ['FOO_BAR', 'foo_bar'],
  ])('derives %s as %s', (binding, expected) => {
    expect(deriveQueueName(binding)).toBe(expected)
  })
})

describe('toCFQueueName', () => {
  it.each([
    ['marktplaats-processor', 'marktplaats-processor'],
    ['foo_bar_baz', 'foo-bar-baz'],
    ['marktplaatsProcessor', 'marktplaats-processor'],
    ['MARKTPLAATS_PROCESSOR', 'marktplaats-processor'],
    ['foo.bar/baz space', 'foo-bar-baz-space'],
    ['foo___bar', 'foo-bar'],
    ['---bar---', 'bar'],
    ['', ''],
  ])('normalises %j to %j', (input, expected) => {
    expect(toCFQueueName(input)).toBe(expected)
  })

  it('producer + consumer derivations agree on the same CF queue name', () => {
    // Producer side: env.QUEUE_MARKTPLAATS_PROCESSOR → derive JS identifier → normalize for CF.
    const producerCF = toCFQueueName(deriveQueueName('QUEUE_MARKTPLAATS_PROCESSOR'))
    // Consumer side: @queue function marktplaats_processor → directly normalize.
    const consumerCF = toCFQueueName('marktplaats_processor')
    expect(producerCF).toBe('marktplaats-processor')
    expect(consumerCF).toBe('marktplaats-processor')
    expect(producerCF).toBe(consumerCF)
  })
})

const V = '1.0.0'
const P = 'cloudflare'

function makeIR(nodes: WorkflowNode[]): WorkflowIR {
  return {
    metadata: { name: 'test', version: 1, createdAt: '', updatedAt: '' },
    nodes,
    edges: [],
    entryNodeId: nodes[0]?.id ?? '',
  }
}

function stepNode(code: string): WorkflowNode {
  return {
    id: 's1',
    name: 'S',
    position: { x: 0, y: 0 },
    type: 'step',
    version: V,
    provider: P,
    data: { code },
  }
}

// A handler that sends each message back to the queue it reads starts itself again without end.
describe('queues a Worker both consumes and can send to', () => {
  const queue = (name: string, resourceId?: string) => ({ name, type: 'queue', resourceId })

  it.each([
    ['its name gives the consumed queue', [queue('QUEUE_JOBS')], ['jobs'], ['jobs']],
    ['it is mapped to the consumed queue', [queue('QUEUE_OUT', 'jobs')], ['jobs'], ['jobs']],
    ['two bindings reach it: said once', [queue('QUEUE_JOBS'), queue('QUEUE_X', 'jobs')], ['jobs'], ['jobs']], // prettier-ignore
    ['it sends to another queue', [queue('QUEUE_DONE')], ['jobs'], []],
    ['it is mapped away from the consumed queue', [queue('QUEUE_JOBS', 'elsewhere')], ['jobs'], []],
    ['the binding is no queue', [{ name: 'JOBS', type: 'kv', resourceId: 'jobs' }], ['jobs'], []],
    ['nothing is consumed', [queue('QUEUE_JOBS')], [], []],
  ])('when %s', (_when, bindings, consumed, expected) => {
    expect(
      selfFedQueues(
        bindings,
        consumed.map((q) => ({ queue: q })),
      ),
    ).toEqual(expected)
  })
})

describe('detectBindings', () => {
  it.each([
    ['kv', 'KV_CACHE', 'const val = await env.KV_CACHE.get("key")'],
    ['d1', 'DB_MAIN', 'await env.DB_MAIN.prepare(sql)'],
    ['r2', 'BUCKET_ASSETS', 'await env.BUCKET_ASSETS.put(key, data)'],
  ] as const)('detects a %s binding from step code', (type, name, code) => {
    const bindings = detectBindings(makeIR([stepNode(code)]))
    expect(bindings).toEqual([{ name, type, source: 'code-scan', nodeId: 's1' }])
  })

  it('includes explicit env bindings', () => {
    const ir = makeIR([])
    const bindings = detectBindings(ir, [{ name: 'MY_SECRET', type: 'secret' }])
    expect(bindings).toHaveLength(1)
    expect(bindings[0]).toEqual({ name: 'MY_SECRET', type: 'secret', source: 'env-binding' })
  })

  it('deduplicates bindings', () => {
    const ir = makeIR([
      {
        id: 's1',
        name: 'S1',
        position: { x: 0, y: 0 },
        type: 'step',
        version: V,
        provider: P,
        data: { code: 'env.KV_CACHE.get("a")' },
      },
      {
        id: 's2',
        name: 'S2',
        position: { x: 0, y: 100 },
        type: 'step',
        version: V,
        provider: P,
        data: { code: 'env.KV_CACHE.put("b", "c")' },
      },
    ])
    const bindings = detectBindings(ir)
    expect(bindings).toHaveLength(1)
  })

  it.each([
    ['queue', 'QUEUE_NOTIFICATIONS', 'await env.QUEUE_NOTIFICATIONS.send({ type: "email" })'],
    ['ai', 'AI', 'const result = await env.AI.run("@cf/meta/llama-3.1-8b-instruct", { prompt })'],
    ['ai', 'AI_CHAT', 'await env.AI_CHAT.run(model, input)'],
    ['vectorize', 'VECTORIZE_INDEX', 'await env.VECTORIZE_INDEX.query(vector, { topK: 5 })'],
    [
      'analytics_engine',
      'ANALYTICS_EVENTS',
      'env.ANALYTICS_EVENTS.writeDataPoint({ blobs: ["signup"] })',
    ],
    ['hyperdrive', 'HYPERDRIVE_PG', 'const connStr = env.HYPERDRIVE_PG.connectionString'],
    ['browser', 'BROWSER', 'const browser = await env.BROWSER.fetch(url)'],
    [
      'service',
      'SERVICE_AUTH',
      'const resp = await env.SERVICE_AUTH.fetch(new Request("https://fake/login"))',
    ],
  ] as const)('detects a %s binding named %s from step code', (type, name, code) => {
    const bindings = detectBindings(makeIR([stepNode(code)]))
    expect(bindings).toHaveLength(1)
    expect(bindings[0]).toMatchObject({ type, name })
  })

  it('detects bindings without underscore suffix', () => {
    const ir = makeIR([
      {
        id: 's1',
        name: 'S',
        position: { x: 0, y: 0 },
        type: 'step',
        version: V,
        provider: P,
        data: {
          code: 'env.KV.get("key"); env.DB.prepare(sql); env.BUCKET.put(k, v); env.QUEUE.send(m)',
        },
      },
    ])
    const bindings = detectBindings(ir)
    expect(bindings).toHaveLength(4)
    expect(bindings.map((b) => b.name).sort()).toEqual(['BUCKET', 'DB', 'KV', 'QUEUE'])
  })

  it('does not false-positive on AI-prefixed non-binding names', () => {
    const ir = makeIR([
      {
        id: 's1',
        name: 'S',
        position: { x: 0, y: 0 },
        type: 'step',
        version: V,
        provider: P,
        data: { code: 'const x = env.AIRFLOW_URL' },
      },
    ])
    const bindings = detectBindings(ir)
    const aiBindings = bindings.filter((b) => b.type === 'ai')
    expect(aiBindings).toHaveLength(0)
  })

  it('returns empty for no bindings', () => {
    const ir = makeIR([
      {
        id: 's1',
        name: 'S',
        position: { x: 0, y: 0 },
        type: 'step',
        version: V,
        provider: P,
        data: { code: 'return 1' },
      },
    ])
    expect(detectBindings(ir)).toEqual([])
  })
})

describe('detectBindings — runtime declarations', () => {
  const baseIr = {
    metadata: { name: 'T', version: 1, createdAt: '', updatedAt: '' },
    entryNodeId: 'n1',
    nodes: [
      {
        id: 'n1',
        type: 'step',
        name: 'n1',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        // Legacy scan would infer KV_CACHE from this code.
        data: { code: 'await env.KV_CACHE.get("k"); await env.DB_MAIN.prepare("...");' },
      },
    ],
    edges: [],
  }

  it('declared bindings are authoritative — no regex inference runs', () => {
    const ir = {
      ...baseIr,
      runtime: {
        resources: [
          { name: 'KV_CACHE', kind: 'kv', resourceId: 'kv-123' },
          { name: 'MY_QUEUE', kind: 'queue' },
          { name: 'BUCKET_ASSETS', kind: 'r2', resourceName: 'assets' },
        ],
      },
    }
    const result = detectBindings(ir as never)
    expect(result).toEqual([
      { name: 'KV_CACHE', type: 'kv', source: 'declaration', resourceId: 'kv-123' },
      { name: 'MY_QUEUE', type: 'queue', source: 'declaration' },
      { name: 'BUCKET_ASSETS', type: 'r2', source: 'declaration', resourceId: 'assets' },
    ])
    // DB_MAIN from the code scan must NOT appear — declarations replace inference.
    expect(result.some((b) => b.name === 'DB_MAIN')).toBe(false)
  })

  it('falls back to regex inference when no declarations exist', () => {
    const inferred = detectBindings(baseIr as never)
    expect(inferred.map((b) => `${b.type}:${b.name}`).sort()).toEqual(['d1:DB_MAIN', 'kv:KV_CACHE'])
    expect(inferred.every((b) => b.source === 'code-scan')).toBe(true)
  })

  it('an empty declarations array also falls back to inference', () => {
    const ir = { ...baseIr, runtime: { resources: [] } }
    expect(detectBindings(ir as never).length).toBeGreaterThan(0)
  })

  it('deduplicates declarations by type and name', () => {
    const ir = {
      ...baseIr,
      runtime: {
        resources: [
          { name: 'KV_CACHE', kind: 'kv' },
          { name: 'KV_CACHE', kind: 'kv', resourceId: 'later' },
        ],
      },
    }
    expect(detectBindings(ir as never)).toHaveLength(1)
  })

  it('detects bindings declared in a profile and used through an accessor', () => {
    const ir = {
      ...baseIr,
      nodes: [
        {
          ...baseIr.nodes[0]!,
          data: {
            code: "import { kv } from '#awaitstep/cloudflare'\nreturn kv(env, 'KV_USERS').get('a')",
          },
        },
      ],
      runtime: {
        files: [
          {
            path: 'providers/cloudflare.ts',
            source: [
              "import { defineCloudflare } from '#awaitstep/cloudflare'",
              'export default defineCloudflare({',
              "  bindings: { DB_MAIN: { kind: 'd1' }, BUCKET_ASSETS: { kind: 'r2', bucket: 'assets' } },",
              '})',
            ].join('\n'),
          },
        ],
      },
    }
    expect(detectBindings(ir as never)).toEqual([
      { name: 'KV_USERS', type: 'kv', source: 'usage' },
      { name: 'DB_MAIN', type: 'd1', source: 'profile' },
      { name: 'BUCKET_ASSETS', type: 'r2', source: 'profile', resourceId: 'assets' },
    ])
  })
})

describe('validateSubWorkflowBindings', () => {
  const ir = (data: Record<string, unknown>) =>
    ({
      nodes: [
        {
          id: 'call',
          type: 'sub_workflow',
          name: 'Call child',
          version: '1.0.0',
          data,
        },
      ],
      edges: [],
    }) as never

  it('requires an export name (or an explicit binding) for Cloudflare', () => {
    const errors = validateSubWorkflowBindings(ir({ workflowId: 'wf_child' }))
    expect(errors).toHaveLength(1)
    expect(errors[0]!.path).toBe('nodes.call.data.workflowName')
  })

  it('accepts an explicit provider binding without an export name', () => {
    expect(
      validateSubWorkflowBindings(
        ir({ workflowId: 'wf_child', params: { cf: { binding: 'CHILD_WORKFLOW' } } }),
      ),
    ).toEqual([])
  })

  it('accepts a named child workflow', () => {
    expect(
      validateSubWorkflowBindings(ir({ workflowId: 'wf_child', workflowName: 'ChildFlow' })),
    ).toEqual([])
  })
})

describe('validateBindingDeclarations', () => {
  const ir = (bindings: unknown) =>
    ({
      metadata: { name: 'T', version: 1, createdAt: '', updatedAt: '' },
      entryNodeId: 'n1',
      nodes: [],
      edges: [],
      runtime: { resources: bindings },
    }) as never

  it('accepts valid declarations and IRs without any', () => {
    expect(validateBindingDeclarations(ir([{ name: 'KV_CACHE', kind: 'kv' }]))).toEqual([])
    expect(validateBindingDeclarations({ nodes: [], edges: [] } as never)).toEqual([])
  })

  it('rejects names that are not valid identifiers', () => {
    const errors = validateBindingDeclarations(ir([{ name: 'my-cache', kind: 'kv' }]))
    expect(errors).toHaveLength(1)
    expect(errors[0].message).toContain('valid identifier')
  })

  it('rejects unknown binding types', () => {
    const errors = validateBindingDeclarations(ir([{ name: 'THING', kind: 'durable_object' }]))
    expect(errors).toHaveLength(1)
    expect(errors[0].message).toContain('unknown kind')
  })
})

describe('workerNameToBinding', () => {
  it('derives a readable identifier from a worker name', () => {
    expect(workerNameToBinding('my-worker')).toBe('MY_WORKER')
    expect(workerNameToBinding('awaitstep-my-script')).toBe('MY_SCRIPT')
  })

  it('never starts the identifier with a digit', () => {
    // AwaitStep's own worker names end in a nanoid, so this is the common
    // case, not an edge case: `env.4FGH.fetch()` does not parse.
    expect(workerNameToBinding('awaitstep-4fgh')).toBe('W_4FGH')
    expect(workerNameToBinding('123-api')).toBe('W_123_API')
  })

  it('returns empty when there is nothing to derive from', () => {
    for (const name of ['', '   ', '---', '...']) {
      expect(workerNameToBinding(name), name).toBe('')
    }
  })
})

describe('validateSubScriptBindings', () => {
  const ir = (nodes: { id: string; name: string; workerName: string }[]) =>
    ({
      metadata: { name: 'T', version: 1, createdAt: '', updatedAt: '' },
      entryNodeId: nodes[0]?.id ?? 'n1',
      nodes: nodes.map((n) => ({
        id: n.id,
        name: n.name,
        type: 'sub_script',
        version: '1.0.0',
        provider: 'cloudflare',
        data: { workerName: n.workerName },
      })),
      edges: [],
    }) as never

  it('accepts workers that derive a usable binding', () => {
    expect(
      validateSubScriptBindings(
        ir([
          { id: 'a', name: 'Call A', workerName: 'awaitstep-4fgh' },
          { id: 'b', name: 'Call B', workerName: 'my-worker' },
        ]),
      ),
    ).toEqual([])
  })

  it('accepts an IR with no sub_script nodes', () => {
    expect(validateSubScriptBindings({ nodes: [], edges: [] } as never)).toEqual([])
  })

  it.each(['', '   '])(
    'reports a node with worker name %j as having no script selected',
    (workerName) => {
      const errors = validateSubScriptBindings(ir([{ id: 'a', name: 'Call', workerName }]))
      expect(errors).toHaveLength(1)
      expect(errors[0]!.nodeId).toBe('a')
      expect(errors[0]!.message).toContain('no script selected')
    },
  )

  it('reports a name that cannot produce a binding at all', () => {
    const errors = validateSubScriptBindings(ir([{ id: 'a', name: 'Call', workerName: '---' }]))
    expect(errors).toHaveLength(1)
    expect(errors[0]!.message).toContain('no letters or digits')
  })

  it('reports two workers that collapse onto one binding', () => {
    // Only one service binding is emitted for a given name, so without this
    // one of the nodes silently calls the other node's worker.
    const errors = validateSubScriptBindings(
      ir([
        { id: 'a', name: 'First', workerName: 'my-worker' },
        { id: 'b', name: 'Second', workerName: 'my.worker' },
      ]),
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]!.nodeId).toBe('b')
    expect(errors[0]!.message).toContain('MY_WORKER')
  })

  it('accepts the same worker called twice', () => {
    expect(
      validateSubScriptBindings(
        ir([
          { id: 'a', name: 'First', workerName: 'my-worker' },
          { id: 'b', name: 'Second', workerName: 'my-worker' },
        ]),
      ),
    ).toEqual([])
  })
})
