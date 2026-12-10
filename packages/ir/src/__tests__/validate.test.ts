import { describe, it, expect } from 'vitest'
import { graphHasCycle, validateIR } from '../validate.js'
import simpleWorkflow from './fixtures/simple-workflow.json'
import branchingWorkflow from './fixtures/branching-workflow.json'

function node(id: string, overrides: Record<string, unknown> = {}) {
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

describe('validateIR', () => {
  it('accepts a valid simple workflow', () => {
    const result = validateIR(simpleWorkflow)
    expect(result.ok).toBe(true)
  })

  it('accepts a valid branching workflow', () => {
    const result = validateIR(branchingWorkflow)
    expect(result.ok).toBe(true)
  })

  it('rejects empty input', () => {
    const result = validateIR({})
    expect(result.ok).toBe(false)
  })

  it('rejects workflow with no nodes', () => {
    const result = validateIR({
      metadata: {
        name: 'empty',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      nodes: [],
      edges: [],
      entryNodeId: 'nope',
    })
    expect(result.ok).toBe(false)
  })

  it('rejects a Sleep Until whose date is an expression, which save and deploy both run through', () => {
    const sleepUntil = {
      id: 'until-1',
      type: 'sleep_until',
      name: 'Until',
      position: { x: 0, y: 200 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { timestamp: '{{trigger.at}}' },
    }
    const last = simpleWorkflow.nodes[simpleWorkflow.nodes.length - 1]!
    const result = validateIR({
      ...simpleWorkflow,
      nodes: [...simpleWorkflow.nodes, sleepUntil],
      edges: [...simpleWorkflow.edges, { id: 'e-until', source: last.id, target: 'until-1' }],
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.map((e) => e.path)).toEqual(['nodes.until-1.data.timestamp'])
    }
  })

  it('rejects workflow with missing entry node', () => {
    const result = validateIR({
      ...simpleWorkflow,
      entryNodeId: 'nonexistent',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((e) => e.message.includes('does not exist'))).toBe(true)
    }
  })

  it('rejects workflow with duplicate node ids', () => {
    const result = validateIR({
      ...simpleWorkflow,
      nodes: [simpleWorkflow.nodes[0], { ...simpleWorkflow.nodes[1], id: 'step-1' }],
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((e) => e.message.includes('Duplicate'))).toBe(true)
    }
  })

  it('rejects workflow with edge referencing nonexistent node', () => {
    const result = validateIR({
      ...simpleWorkflow,
      edges: [{ id: 'e1', source: 'step-1', target: 'ghost' }],
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((e) => e.message.includes('ghost'))).toBe(true)
    }
  })

  it('rejects workflow with a cycle', () => {
    const result = validateIR({
      metadata: {
        name: 'cyclic',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      nodes: [node('a'), node('b')],
      edges: [
        { id: 'e1', source: 'a', target: 'b' },
        { id: 'e2', source: 'b', target: 'a' },
      ],
      entryNodeId: 'a',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((e) => e.message.includes('cycle'))).toBe(true)
    }
  })

  it('reports unreachable nodes', () => {
    const result = validateIR({
      metadata: {
        name: 'unreachable',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      nodes: [node('a'), node('b', { position: { x: 100, y: 0 } })],
      edges: [],
      entryNodeId: 'a',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors).toContainEqual({
        path: 'nodes',
        nodeId: 'b',
        message: 'b is not connected to the workflow’s start, so it would never run.',
      })
    }
  })

  it('rejects missing required fields', () => {
    const result = validateIR({
      metadata: {
        name: 'bad',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      nodes: [{ id: 'a', type: 'step', name: 'A', position: { x: 0, y: 0 } }],
      edges: [],
      entryNodeId: 'a',
    })
    expect(result.ok).toBe(false)
  })

  it('accepts any node type string', () => {
    const result = validateIR({
      metadata: {
        name: 'custom-workflow',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      nodes: [node('a', { type: 'stripe-charge' })],
      edges: [],
      entryNodeId: 'a',
    })
    expect(result.ok).toBe(true)
  })
})

describe('validateIR node id control characters', () => {
  const base = () => ({ ...structuredClone(simpleWorkflow) })

  function withNodeId(id: string) {
    const ir = base()
    const oldId = ir.nodes[0]!.id
    ir.entryNodeId = id
    ir.nodes = [{ ...ir.nodes[0]!, id }, ...ir.nodes.slice(1)]
    ir.edges = ir.edges.map((edge) => ({
      ...edge,
      source: edge.source === oldId ? id : edge.source,
      target: edge.target === oldId ? id : edge.target,
    }))
    return ir
  }

  it.each([
    ['CR', 'x\r] {} * { display:none }'],
    ['LF', 'a\nb'],
    ['form feed', 'a\fb'],
    ['NUL', 'a\u0000b'],
    ['DEL', 'a\u007fb'],
    ['C1 control', 'a\u0085b'],
    ['line separator', 'a\u2028b'],
  ])('rejects a node id containing %s', (_name, id) => {
    expect(validateIR(withNodeId(id)).ok).toBe(false)
  })

  it('still accepts ids with quotes, brackets, spaces and non-ASCII text', () => {
    const result = validateIR(withNodeId('a"] [b] \'é 日本'))
    expect(result.ok).toBe(true)
  })
})

describe('graphHasCycle', () => {
  const chain = (length: number) => ({
    ids: Array.from({ length }, (_, i) => `n${i}`),
    edges: Array.from({ length: length - 1 }, (_, i) => ({ source: `n${i}`, target: `n${i + 1}` })),
  })

  it('checks a 50,000-node chain without running out of stack', () => {
    const { ids, edges } = chain(50_000)
    expect(graphHasCycle(ids, edges)).toBe(false)
    expect(graphHasCycle(ids, [...edges, { source: 'n49999', target: 'n0' }])).toBe(true)
  })

  it.each([
    ['a self-loop', [{ source: 'a', target: 'a' }], true],
    ['a diamond', [{ source: 'a', target: 'b' }, { source: 'a', target: 'c' }, { source: 'b', target: 'd' }, { source: 'c', target: 'd' }], false], // prettier-ignore
    ['an edge to a node that does not exist', [{ source: 'a', target: 'missing' }], false],
  ])('reads %s', (_shape, edges, cyclic) => {
    expect(graphHasCycle(['a', 'b', 'c', 'd'], edges)).toBe(cyclic)
  })
})
