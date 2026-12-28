import { describe, expect, it } from 'vitest'
import type { WorkflowNode } from '@awaitstep/ir'
import {
  expressionDiagnostics,
  expressionScopes,
  graphExpressionProblems,
  topologicalRanks,
} from '../expression-scope.js'
import { inputNamesOf } from '../input-names.js'
import { MAX_MERGE_SCOPE_WORK } from '../dag.js'
import { pathScopeOf } from '../path-scope.js'

function node(id: string, name: string, data: Record<string, unknown> = {}): WorkflowNode {
  return { id, type: 'step', name, version: '1.0.0', provider: 'cloudflare', data }
}

describe('graphExpressionProblems', () => {
  const nodes = [
    node('a', 'Fetch user'),
    node('b', 'Greet', { greeting: 'Hi {{Fetch_user.name}} {{c.x}}', label: '{{}}' }),
    node('c', 'Send'),
  ]
  const edges = [
    { source: 'a', target: 'b' },
    { source: 'b', target: 'c' },
  ]

  it('checks every node against the steps before it', () => {
    expect(graphExpressionProblems({ nodes, edges }).map((p) => [p.nodeId, p.field])).toEqual([
      ['b', 'greeting'],
      ['b', 'label'],
    ])
  })

  it('asks which step is meant when a name is another step’s id, in lowercase documents', () => {
    const graph = {
      nodes: [
        node('get_order', 'Load draft'),
        node('x', 'Get order'),
        node('y', 'Send', { text: '{{get_order.id}} {{inputs.get_order.id}}' }),
      ],
      edges: [
        { source: 'get_order', target: 'x' },
        { source: 'x', target: 'y' },
      ],
    }
    const problems = (nameStyle?: 'lowercase') =>
      graphExpressionProblems({ ...graph, ...(nameStyle && { nameStyle }) }).map(
        ({ expression }) => expression,
      )
    expect(problems('lowercase')).toEqual(['{{get_order.id}}'])
    expect(problems()).not.toContain('{{get_order.id}}')
  })

  it('words diagnostics with the node name', () => {
    expect(expressionDiagnostics({ nodes, edges })[0]).toEqual({
      source: 'ir',
      nodeId: 'b',
      message: 'Greet: “c” runs after this node. Use a step that runs before it.',
    })
  })

  it('treats a node on a cycle as having nothing before it', () => {
    const cyclic = [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'a' },
    ]
    const problems = graphExpressionProblems({
      nodes: [node('a', 'A', { x: '{{b.y}}' }), node('b', 'B')],
      edges: cyclic,
    })
    expect(problems).toHaveLength(1)
  })

  it('leaves a node of an unknown type to the check that says it isn’t installed', () => {
    const custom = { ...node('x', 'Mystery', { script: 'return {{}}' }), type: 'custom:gone' }
    const graph = { nodes: [custom], edges: [] }
    expect(graphExpressionProblems(graph, () => undefined)).toEqual([])
    expect(graphExpressionProblems(graph)).toHaveLength(1)
  })

  it('ranks a large graph without copying a set per node', () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({ id: `n${i}` }))
    const chain = many.slice(1).map((n, i) => ({ source: `n${i}`, target: n.id }))
    const started = performance.now()
    const ranks = topologicalRanks(many, chain)
    expect(ranks.get('n4999')).toBe(4999)
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe('expressionDiagnostics on a graph with many problems', () => {
  it('lists a limited number and counts the rest', () => {
    const many = Array.from({ length: 80 }, (_, i) => node(`n${i}`, `N${i}`, { x: '{{}}' }))
    const diagnostics = expressionDiagnostics({ nodes: many, edges: [] })
    expect(diagnostics).toHaveLength(51)
    expect(diagnostics.at(-1)).toEqual({
      source: 'ir',
      message: 'Fix these first: more expressions may need fixing.',
    })
  })
})

describe('inputNamesOf', () => {
  it('does not walk a graph where two nodes share an id: every other node’s names pass', () => {
    // A loop whose body edge points at its own id: walked as blocks, this never ended.
    const names = inputNamesOf({
      nodes: [
        { ...node('n0', 'Each', { loopType: 'forEach', collection: '[1]' }), type: 'loop' },
        node('n0', 'Body'),
        node('n1', 'Other'),
      ],
      edges: [{ id: 'e', source: 'n0', target: 'n0', label: 'body' }],
      entryNodeId: 'n0',
    })
    expect(['Other', 'item', 'Each'].map((name) => names('n0').has(name))).toEqual([
      true,
      false,
      false,
    ])
  })
})

describe('expressionScopes for a field still being written', () => {
  // A join after a branch: one arm runs `a1` and declares `message`, the other runs `b1`. `use`
  // reads nothing yet, as a field being typed or a list of suggestions asks about it.
  const step = (id: string, data: Record<string, unknown>) => node(id, id, data)
  const nodes = [
    step('s0', { code: 'return { n: 1 }' }),
    {
      ...node('br', 'br'),
      type: 'branch',
      data: {
        branches: [
          { label: 'a', condition: 's0.n > 0' },
          { label: 'b', condition: '' },
        ],
      },
    },
    step('a1', { code: 'return { v: 1 }' }),
    step('m', { code: 'const message = 1', inline: true }),
    step('b1', { code: 'return { v: 2 }' }),
    step('use', {}),
  ]
  const edges = [
    { id: 'e1', source: 's0', target: 'br' },
    { id: 'e2', source: 'br', target: 'a1', label: 'a' },
    { id: 'e3', source: 'a1', target: 'm' },
    { id: 'e4', source: 'br', target: 'b1', label: 'b' },
    { id: 'e5', source: 'm', target: 'use' },
    { id: 'e6', source: 'b1', target: 'use' },
  ]
  const scope = expressionScopes(nodes, edges, { nodes, edges, entryNodeId: 's0' }).scopeOf('use')

  it('offers only what every path has, for names the graph does not read yet', () => {
    expect(scope.upstream.has('s0')).toBe(true)
    expect(scope.upstream.has('a1')).toBe(false)
    expect(scope.upstream.gap?.('a1')).toEqual({ kind: 'some-paths', path: 'b1' })
    expect(scope.inputNames?.has('message')).toBe(false)
    expect(scope.inputNames?.gap?.('message')).toEqual({ kind: 'some-paths', path: 'b1' })
  })
})

describe('pathScopeOf on a graph whose steps declare many names', () => {
  // A join after 60 arms, then a branch whose arm runs a step declaring 40,000 names. Each arm
  // into the join is a path to try, and each would index the big step again: the budget is
  // shared by every path tried, and paid before a block is indexed.
  it('indexes no more than the budget across all the paths it tries', () => {
    const arms = 60
    const many = Array.from({ length: 40_000 }, (_, i) => `n${i}`)
    const nodes = [
      node('s0', 's0'),
      {
        ...node('b', 'b'),
        type: 'branch',
        data: {
          branches: Array.from({ length: arms }, (_, i) => ({ label: `l${i}`, condition: '' })),
        },
      },
      ...Array.from({ length: arms }, (_, i) => node(`a${i}`, `a${i}`)),
      node('j', 'j'),
      {
        ...node('c', 'c'),
        type: 'branch',
        data: {
          branches: [
            { label: 'p', condition: '' },
            { label: 'q', condition: '' },
          ],
        },
      },
      node('big', 'big'),
      node('y', 'y'),
      node('t', 't'),
    ]
    const edges = [
      { id: 'e0', source: 's0', target: 'b' },
      ...Array.from({ length: arms }, (_, i) => [
        { id: `in${i}`, source: 'b', target: `a${i}`, label: `l${i}` },
        { id: `out${i}`, source: `a${i}`, target: 'j' },
      ]).flat(),
      { id: 'e1', source: 'j', target: 'c' },
      { id: 'e2', source: 'c', target: 'big', label: 'p' },
      { id: 'e3', source: 'big', target: 'y' },
      { id: 'e4', source: 'c', target: 't', label: 'q' },
    ]
    // Counts the names walked, not how often a block's size is looked up.
    let read = 0
    class Walked extends Array<string> {
      override *[Symbol.iterator]() {
        for (let i = 0; i < this.length; i++) {
          read++
          yield this[i]!
        }
      }
    }
    const counted = new Map<string, readonly string[]>([['big', Walked.from(many) as Walked]])
    const scope = pathScopeOf({ metadata: {}, nodes, edges, entryNodeId: 's0' } as never, counted)
    scope.verdict('j', 'unset')
    scope.verdict('y', 'unset')
    // The first reading is the graph as written, read in full once; the rest share the budget.
    expect(read).toBeLessThanOrEqual(2 * many.length + MAX_MERGE_SCOPE_WORK)
  })
})
