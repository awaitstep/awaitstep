import { describe, it, expect } from 'vitest'
import {
  detectBindings,
  detectBindingsFromSource,
  selfFedQueues,
  validateCallBindings,
  deriveQueueName,
  toCFQueueName,
  validateBindingDeclarations,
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

  it.each([
    ['a commented-out line', '// const row = await env.DB.prepare(sql).first()\nreturn 1'],
    ['a block comment', '/* env.KV_CACHE.get(key) */ return 1'],
    ['a string', "const hint = 'set env.DB.prepare in the Bindings panel'"],
    ["a template literal's text", 'const hint = `env.AI.run(model)`'],
    ['a secret passed to fetch', 'await fetch(env.DB_URL)'],
    ['a token in a header', 'const auth = `Bearer ${env.AI_GATEWAY_TOKEN}`'],
    ['a URL read as a string', 'const base = env.SERVICE_URL.trim()'],
    ['a value assigned', 'const key = env.KV_PREFIX'],
    ['a string method on a setting', 'const parts = env.DB_CONN.split(";")'],
  ])('finds no binding in %s', (_, code) => {
    expect(detectBindings(makeIR([stepNode(code)]))).toEqual([])
    expect(detectBindingsFromSource(code)).toEqual([])
  })

  it.each([
    ['d1', 'DB', 'const row = await env.DB.prepare(sql).first()'],
    ['d1', 'DB', 'const row = await ctx.env?.DB?.prepare(sql).first()'],
    ['ai', 'AI', 'const out = await env.AI.run(model, { prompt: `${env.AI.name}` })'],
    ['browser', 'BROWSER', 'const browser = await puppeteer.launch(env.BROWSER)'],
    ['d1', 'DB', 'const db = drizzle(env.DB)'],
    ['d1', 'DB', 'const db = env.DB\nawait db.prepare(sql).run()'],
    ['d1', 'DB', 'await env.DB!.prepare(sql).run()'],
    ['d1', 'DB', 'await (env.DB as D1Database).prepare(sql).run()'],
    ['ai', 'AI', 'const model = createWorkersAI({ binding: env.AI })'],
    ['kv', 'KV_CACHE', 'const hit = await cacheGet(env.KV_CACHE, key)'],
    ['service', 'SERVICE_SEARCH', 'const hits = await env.SERVICE_SEARCH.search(q)'],
  ] as const)('still finds a %s binding %s used as a resource', (type, name, code) => {
    expect(detectBindings(makeIR([stepNode(code)]))).toEqual([
      { name, type, source: 'code-scan', nodeId: 's1' },
    ])
  })

  it('reads a large field in linear time, however many reads look like a cast', () => {
    const hostile = 'env.DB as X<'.repeat(40_000)
    const started = performance.now()
    detectBindingsFromSource(hostile)
    expect(performance.now() - started).toBeLessThan(1_000)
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

  it('rejects one binding name declared with two kinds', () => {
    const errors = validateBindingDeclarations(
      ir([
        { name: 'KV_USERS', kind: 'kv' },
        { name: 'KV_USERS', kind: 'd1' },
      ]),
    )
    expect(errors).toHaveLength(1)
    expect(errors[0].message).toContain('KV_USERS')
    expect(errors[0].message).toContain('one kind')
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

describe('validateCallBindings', () => {
  const ir = (
    nodes: { type?: string; data: Record<string, unknown> }[],
    resources: { name: string; kind: string }[] = [],
  ) =>
    ({
      nodes: nodes.map((n, i) => ({
        id: `call${i}`,
        name: `Call ${i}`,
        type: n.type ?? 'sub_script',
        version: '1.0.0',
        provider: 'cloudflare',
        data: n.data,
      })),
      edges: [],
      runtime: { resources },
    }) as never
  const worker = (scriptName: string, binding?: string) => ({
    data: { target: 'cloudflare', params: { cf: { scriptName, ...(binding && { binding }) } } },
  })
  const workflow = (className: string, binding?: string) => ({
    type: 'sub_workflow',
    data: {
      target: 'cloudflare',
      params: {
        cf: { scriptName: 'w', workflowName: 'n', className, ...(binding && { binding }) },
      },
    },
  })
  const picked = (type: string, id: string, binding?: string) => ({
    type,
    data: {
      target: 'awaitstep',
      [type === 'sub_workflow' ? 'workflowId' : 'scriptId']: id,
      ...(binding && { params: { cf: { binding } } }),
    },
  })

  it('accepts usable bindings, one target called twice, and leaves an unnamed call to the IR', () => {
    expect(
      validateCallBindings(
        ir([
          worker('awaitstep-4fgh'),
          worker('my-worker'),
          picked('sub_script', 'fn_1'),
          picked('sub_script', 'fn_1'),
          picked('sub_workflow', 'wf_1'),
          { type: 'sub_workflow', data: { target: 'awaitstep' } },
        ]),
      ),
    ).toEqual([])
  })

  it.each([
    ['a typed Worker with no letters or digits', [worker('---')], [], 'has no binding'],
    ['a class with no letters or digits', [workflow('$$')], [], 'has no binding'],
    [
      'a renamed binding that is no identifier',
      [worker('w', 'my-binding')],
      [],
      'letters, digits and underscores',
    ],
    [
      'a class that starts with a digit',
      [workflow('9Lives')],
      [],
      'letters, digits and underscores',
    ],
    [
      'a renamed binding in AwaitStep’s own names',
      [worker('w', 'AWAITSTEP_RUN_TRACKER')],
      [],
      'are AwaitStep’s own',
    ],
    [
      'the workflow’s own binding',
      [picked('sub_workflow', 'wf_1', 'WORKFLOW')],
      [],
      'the workflow’s own binding',
    ],
    [
      'a declared resource’s name',
      [worker('w', 'KV_CACHE')],
      [{ name: 'KV_CACHE', kind: 'kv' }],
      'the resource "KV_CACHE"',
    ],
    [
      'two Workers collapsing onto one binding',
      [worker('my-worker'), worker('my.worker')],
      [],
      'for different targets',
    ],
    [
      'a workflow and a function renamed alike',
      [picked('sub_workflow', 'wf_1', 'CHILD'), picked('sub_script', 'fn_1', 'CHILD')],
      [],
      'for different targets',
    ],
  ])('refuses %s', (_, nodes, resources, message) => {
    const errors = validateCallBindings(ir(nodes, resources))
    expect(errors).toEqual([
      expect.objectContaining({
        nodeId: `call${nodes.length - 1}`,
        message: expect.stringContaining(message),
      }),
    ])
  })
})
