import { describe, it, expect } from 'vitest'
import { validateIR } from '../validate.js'
import { MAX_GRAPH_NODES } from '../graph-size.js'
import type { WorkflowNode } from '../types.js'

function node(id: string, overrides: Partial<WorkflowNode> = {}): WorkflowNode {
  return {
    id,
    type: 'step',
    name: id,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data: { code: 'return 1;' },
    ...overrides,
  }
}

const meta = {
  name: 'test',
  version: 1,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}

describe('try_catch validation', () => {
  it('accepts valid try/catch', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [node('tc', { type: 'try_catch', data: {} }), node('try-step'), node('catch-step')],
      edges: [
        { id: 'e1', source: 'tc', target: 'try-step', label: 'try' },
        { id: 'e2', source: 'tc', target: 'catch-step', label: 'catch' },
      ],
      entryNodeId: 'tc',
    })
    expect(result.ok).toBe(true)
  })

  it('accepts try/catch/finally', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [
        node('tc', { type: 'try_catch', data: {} }),
        node('try-step'),
        node('catch-step'),
        node('finally-step'),
      ],
      edges: [
        { id: 'e1', source: 'tc', target: 'try-step', label: 'try' },
        { id: 'e2', source: 'tc', target: 'catch-step', label: 'catch' },
        { id: 'e3', source: 'tc', target: 'finally-step', label: 'finally' },
      ],
      entryNodeId: 'tc',
    })
    expect(result.ok).toBe(true)
  })

  it('rejects try_catch missing try edge', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [node('tc', { type: 'try_catch', data: {} }), node('catch-step')],
      edges: [{ id: 'e1', source: 'tc', target: 'catch-step', label: 'catch' }],
      entryNodeId: 'tc',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((e) => e.message.includes('"try" edge'))).toBe(true)
    }
  })

  it('rejects try_catch missing catch edge', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [node('tc', { type: 'try_catch', data: {} }), node('try-step')],
      edges: [{ id: 'e1', source: 'tc', target: 'try-step', label: 'try' }],
      entryNodeId: 'tc',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((e) => e.message.includes('"catch" edge'))).toBe(true)
    }
  })

  it('rejects invalid edge labels on try_catch', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [
        node('tc', { type: 'try_catch', data: {} }),
        node('try-step'),
        node('catch-step'),
        node('bad-step'),
      ],
      edges: [
        { id: 'e1', source: 'tc', target: 'try-step', label: 'try' },
        { id: 'e2', source: 'tc', target: 'catch-step', label: 'catch' },
        { id: 'e3', source: 'tc', target: 'bad-step', label: 'invalid' },
      ],
      entryNodeId: 'tc',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((e) => e.message.includes('"invalid"'))).toBe(true)
    }
  })
})

describe('loop validation', () => {
  it('accepts valid forEach loop', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [
        node('loop', {
          type: 'loop',
          data: {
            loopType: 'forEach',
            collection: '{{items}}',
            itemVar: 'item',
          },
        }),
        node('body-step'),
      ],
      edges: [{ id: 'e1', source: 'loop', target: 'body-step', label: 'body' }],
      entryNodeId: 'loop',
    })
    expect(result.ok).toBe(true)
  })

  const looping = (data: Record<string, unknown>, config?: Record<string, unknown>) =>
    validateIR({
      metadata: meta,
      nodes: [node('loop', { type: 'loop', data }), node('body-step', config ? { config } : {})],
      edges: [{ id: 'e1', source: 'loop', target: 'body-step', label: 'body' }],
      entryNodeId: 'loop',
    })
  const refusal = (result: ReturnType<typeof validateIR>) =>
    result.ok ? null : result.errors.map((e) => `${e.path}: ${e.message}`)

  it('accepts valid while loop', () => {
    expect(looping({ loopType: 'while', condition: 'status !== "done"' }).ok).toBe(true)
    // Blank repeats until a Break node; the generated loop stops itself after its most iterations.
    expect(looping({ loopType: 'while' }).ok).toBe(true)
    expect(looping({ loopType: 'while', condition: 'true', maxIterations: 500 }).ok).toBe(true)
  })

  // Each of these ran, and was billed, for as long as the provider let it: nothing bounded them.
  it.each([
    [
      'a while loop allowed more iterations than any may have',
      { loopType: 'while', condition: 'true', maxIterations: 10_000_001 },
      'nodes.loop.data.maxIterations: while loop "loop" takes a whole number of iterations from 1 to 10000000',
    ],
    [
      'a while loop allowed no iterations',
      { loopType: 'while', condition: 'true', maxIterations: 0 },
      'nodes.loop.data.maxIterations: while loop "loop" takes a whole number of iterations from 1 to 10000000',
    ],
    [
      'a times loop past the most turns',
      { loopType: 'times', count: 10_001 },
      'nodes.loop.data.count: times loop "loop" takes a whole count of at most 10000',
    ],
    [
      'a times loop whose count, stored as text, is past the most turns',
      { loopType: 'times', count: '50000' },
      'nodes.loop.data.count: times loop "loop" takes a whole count of at most 10000',
    ],
    [
      'a times loop with a fraction of a turn',
      { loopType: 'times', count: 2.5 },
      'nodes.loop.data.count: times loop "loop" takes a whole count of at most 10000',
    ],
    [
      // Written into the loop as it stands, it would run a hundred million times.
      'a times loop whose count is code',
      { loopType: 'times', count: '1e4*1e4' },
      'nodes.loop.data.count: times loop "loop" takes a whole count of at most 10000',
    ],
  ])('rejects %s', (_name, data, message) => {
    expect(refusal(looping(data))).toEqual([message])
  })

  it('accepts a times loop at the most turns', () => {
    expect(looping({ loopType: 'times', count: 10_000 }).ok).toBe(true)
  })

  it('rejects a step given more retries than any may have, on its config or its own field', () => {
    const times = { loopType: 'times', count: 2 }
    expect(looping(times, { retries: { limit: 100, delay: '1 second' } }).ok).toBe(true)
    expect(refusal(looping(times, { retries: { limit: 101, delay: '1 second' } }))).toEqual([
      'nodes.body-step.config.retries.limit: "body-step" may retry at most 100 times',
    ])
    const loose = validateIR({
      metadata: meta,
      nodes: [node('work', { data: { code: 'return 1;', retryLimit: 5000 } })],
      edges: [],
      entryNodeId: 'work',
    })
    expect(refusal(loose)).toEqual([
      'nodes.work.data.retryLimit: "work" may retry at most 100 times',
    ])
  })

  it.each([
    ['5000', false],
    ['3', true],
  ])('reads a retry limit saved as text (%s) as its number', (retryLimit, ok) => {
    const saved = validateIR({
      metadata: meta,
      nodes: [node('work', { data: { code: 'return 1;', retryLimit } })],
      edges: [],
      entryNodeId: 'work',
    })
    expect(saved.ok).toBe(ok)
  })

  it('accepts valid times loop', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [
        node('loop', {
          type: 'loop',
          data: { loopType: 'times', count: 5 },
        }),
        node('body-step'),
      ],
      edges: [{ id: 'e1', source: 'loop', target: 'body-step', label: 'body' }],
      entryNodeId: 'loop',
    })
    expect(result.ok).toBe(true)
  })

  it('rejects loop without body edge', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [
        node('loop', {
          type: 'loop',
          data: {
            loopType: 'forEach',
            collection: '{{items}}',
            itemVar: 'item',
          },
        }),
      ],
      edges: [],
      entryNodeId: 'loop',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((e) => e.message.includes('"body" edge'))).toBe(true)
    }
  })

  it('rejects invalid loopType', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [
        node('loop', {
          type: 'loop',
          data: { loopType: 'invalid' },
        }),
        node('body-step'),
      ],
      edges: [{ id: 'e1', source: 'loop', target: 'body-step', label: 'body' }],
      entryNodeId: 'loop',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((e) => e.message.includes('loopType'))).toBe(true)
    }
  })

  it('rejects forEach loop without collection', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [
        node('loop', {
          type: 'loop',
          data: { loopType: 'forEach' },
        }),
        node('body-step'),
      ],
      edges: [{ id: 'e1', source: 'loop', target: 'body-step', label: 'body' }],
      entryNodeId: 'loop',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((e) => e.message.includes('collection'))).toBe(true)
    }
  })

  // Generated step names carry one loop's round only (`[${_loop_i}]`), so a loop inside another
  // would ask Cloudflare for the same step name in every outer round. The refusal must hold
  // through every container a loop's body can hold, not only a direct body edge.
  const inner = { id: 'inner', type: 'loop', data: { loopType: 'times', count: 2 } }
  it.each([
    ['directly in the body', [], [{ source: 'outer', target: 'inner', label: 'body' }]],
    [
      'in a parallel arm',
      [{ id: 'par', type: 'parallel', data: {} }, { id: 'other' }],
      [
        { source: 'outer', target: 'par', label: 'body' },
        { source: 'par', target: 'inner', label: 'a' },
        { source: 'par', target: 'other', label: 'b' },
      ],
    ],
    [
      'in a branch arm',
      [
        {
          id: 'br',
          type: 'branch',
          data: {
            branches: [
              { label: 'yes', condition: 'true' },
              { label: 'no', condition: '' },
            ],
          },
        },
      ],
      [
        { source: 'outer', target: 'br', label: 'body' },
        { source: 'br', target: 'inner', label: 'yes' },
      ],
    ],
  ])('rejects a loop %s of another loop', (_where, extra, edges) => {
    const result = validateIR({
      metadata: meta,
      nodes: [
        node('outer', { type: 'loop', data: { loopType: 'times', count: 3 } }),
        node('inner', inner),
        node('body-step'),
        ...extra.map(({ id, ...rest }) => node(id, rest)),
      ],
      edges: [
        ...edges.map((e, i) => ({ id: `e${i}`, ...e })),
        { id: 'eb', source: 'inner', target: 'body-step', label: 'body' },
      ],
      entryNodeId: 'outer',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((e) => e.message.includes('Nested loops'))).toBe(true)
    }
  })

  it('reports a loop that follows another inner loop in the same body', () => {
    const loop = (id: string) => node(id, { type: 'loop', data: { loopType: 'times', count: 2 } })
    const result = validateIR({
      metadata: meta,
      nodes: [loop('outer'), loop('first'), node('step'), loop('second'), node('last')],
      edges: [
        { id: 'e1', source: 'outer', target: 'first', label: 'body' },
        { id: 'e2', source: 'first', target: 'step', label: 'body' },
        { id: 'e3', source: 'first', target: 'second', label: 'then' },
        { id: 'e4', source: 'second', target: 'last', label: 'body' },
      ],
      entryNodeId: 'outer',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(
        result.errors.filter((e) => e.message.includes('Nested loops')).map((e) => e.nodeId),
      ).toEqual(['first', 'second'])
    }
  })

  it('reports each nested loop once, at the most nodes a workflow may hold', () => {
    const count = MAX_GRAPH_NODES
    const result = validateIR({
      metadata: meta,
      nodes: Array.from({ length: count }, (_, i) =>
        node(`l${i}`, { type: 'loop', data: { loopType: 'times', count: 2 } }),
      ),
      edges: Array.from({ length: count - 1 }, (_, i) => ({
        id: `e${i}`,
        source: `l${i}`,
        target: `l${i + 1}`,
        label: 'body',
      })),
      entryNodeId: 'l0',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      const nested = result.errors.filter((e) => e.message.includes('Nested loops'))
      expect(nested).toHaveLength(count - 1)
    }
  })
})

describe('exit (break/return) validation', () => {
  it('accepts exit inside loop body', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [
        node('loop', {
          type: 'loop',
          data: { loopType: 'while' },
        }),
        node('work', { data: { code: 'return 1;' } }),
        node('brk', { type: 'break', data: { condition: 'work.done' } }),
      ],
      edges: [
        { id: 'e1', source: 'loop', target: 'work', label: 'body' },
        { id: 'e2', source: 'work', target: 'brk' },
      ],
      entryNodeId: 'loop',
    })
    expect(result.ok).toBe(true)
  })

  it('accepts exit outside loop (generates return)', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [
        node('step1', { data: { code: 'return 1;' } }),
        node('brk', { type: 'break', data: {} }),
      ],
      edges: [{ id: 'e1', source: 'step1', target: 'brk' }],
      entryNodeId: 'step1',
    })
    expect(result.ok).toBe(true)
  })
})

describe('sub_workflow validation', () => {
  it('accepts valid sub_workflow', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [
        node('sub', {
          type: 'sub_workflow',
          data: {
            workflowId: 'wf_abc',
            workflowName: 'order-fulfillment',
            waitForCompletion: true,
          },
        }),
      ],
      edges: [],
      entryNodeId: 'sub',
    })
    expect(result.ok).toBe(true)
  })

  it('accepts sub_workflow without a provider export name', () => {
    const result = validateIR({
      metadata: meta,
      nodes: [
        node('sub', {
          type: 'sub_workflow',
          data: { workflowId: 'wf_abc' },
        }),
      ],
      edges: [],
      entryNodeId: 'sub',
    })
    expect(result.ok).toBe(true)
  })

  it.each([
    [{ target: 'awaitstep' }, 'nodes.sub.data.workflowId', 'Pick a workflow to call.'],
    [
      { target: 'cloudflare', params: { cf: { scriptName: 'billing', workflowName: 'charge' } } },
      'nodes.sub.data.params.cf.className',
      'Enter the class the Worker exports.',
    ],
  ])('refuses a Call Workflow that names no target (%j)', (data, path, message) => {
    const result = validateIR({
      metadata: meta,
      nodes: [node('sub', { type: 'sub_workflow', data })],
      edges: [],
      entryNodeId: 'sub',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors).toContainEqual({ path, message: `"sub": ${message}`, nodeId: 'sub' })
    }
  })
})
