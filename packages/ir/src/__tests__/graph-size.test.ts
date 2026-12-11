import { describe, expect, it } from 'vitest'
import {
  DEFAULT_NODE_LIMIT,
  MAX_GRAPH_EDGES,
  MAX_GRAPH_NODES,
  MAX_NODE_LIMIT,
  MIN_NODE_LIMIT,
  graphSizeProblem,
  isNodeLimit,
  nodeLimitProblem,
} from '../graph-size.js'
import { validateArtifact } from '../validate.js'

/** `count` steps in a row: a valid workflow (or function) of exactly that many nodes. */
function chain(count: number, kind?: 'script') {
  const nodes = Array.from({ length: count }, (_, i) => ({
    id: `s${i}`,
    type: 'step',
    name: `s${i}`,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    data: { code: 'return 1;' },
  }))
  const edges = nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: `s${i}`, target: n.id }))
  return {
    ...(kind && { kind }),
    metadata: { name: 'w', version: 1, createdAt: '', updatedAt: '' },
    nodes,
    edges,
    entryNodeId: 's0',
  }
}

/** A chain with extra copies of its first connection, to reach `count` connections. */
function withEdges(count: number) {
  const ir = chain(10)
  const extra = Array.from({ length: count - ir.edges.length }, (_, i) => ({
    id: `x${i}`,
    source: 's0',
    target: 's1',
  }))
  return { ...ir, edges: [...ir.edges, ...extra] }
}

describe('graph size ceilings', () => {
  it.each([
    ['a workflow at the node ceiling', chain(MAX_GRAPH_NODES)],
    ['a function at the node ceiling', chain(MAX_GRAPH_NODES, 'script')],
  ])('saves %s', (_, ir) => {
    expect(validateArtifact(ir).ok).toBe(true)
  })

  it.each([
    [
      'one node over',
      chain(MAX_GRAPH_NODES + 1),
      'nodes',
      `A workflow can have at most ${MAX_GRAPH_NODES} nodes; this one has ${MAX_GRAPH_NODES + 1}.`,
    ],
    [
      'a function one node over',
      chain(MAX_GRAPH_NODES + 1, 'script'),
      'nodes',
      `A function can have at most ${MAX_GRAPH_NODES} nodes`,
    ],
    [
      'one connection over',
      withEdges(MAX_GRAPH_EDGES + 1),
      'edges',
      'A workflow can have at most 1,000 connections; this one has 1,001.',
    ],
    [
      'one branch condition over',
      {
        ...chain(1),
        nodes: [
          {
            ...chain(1).nodes[0]!,
            type: 'branch',
            data: {
              branches: Array.from({ length: MAX_GRAPH_EDGES + 1 }, (_, i) => ({
                label: `c${i}`,
                condition: 'true',
              })),
            },
          },
        ],
      },
      'nodes',
      'A workflow can have at most 1,000 branch conditions; this one has 1,001.',
    ],
  ])('refuses %s, naming the ceiling, before any other check', (_, ir, path, message) => {
    const result = validateArtifact(ir)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]!.path).toBe(path)
    expect(result.errors[0]!.message).toContain(message)
  })

  it('takes a graph with exactly the connection ceiling', () => {
    expect(graphSizeProblem(withEdges(MAX_GRAPH_EDGES))).toBeNull()
  })
})

describe('node limit', () => {
  it.each([
    ['at the limit', 100, 100, 0, null],
    [
      'one over, on a first save',
      101,
      100,
      0,
      'This workflow has 101 nodes, and the limit is 100.',
    ],
    [
      'one over, adding to a version under it',
      101,
      100,
      90,
      'and the limit is 100. Remove 1 node,',
    ],
    ['over a lowered limit, adding no nodes', 120, 100, 120, null],
    ['over a lowered limit, removing nodes', 110, 100, 120, null],
    [
      'over a lowered limit, adding one',
      121,
      100,
      120,
      'It was over the limit already, so a save may not add nodes: remove 1 node.',
    ],
  ])('judges a save %s', (_, nodes, limit, before, message) => {
    const problem = nodeLimitProblem('workflow', nodes, limit, before)
    if (message === null) expect(problem).toBeNull()
    else expect(problem?.message).toContain(message)
  })

  it.each([
    [DEFAULT_NODE_LIMIT, true],
    [MIN_NODE_LIMIT, true],
    [MAX_NODE_LIMIT, true],
    [MIN_NODE_LIMIT - 1, false],
    [MAX_NODE_LIMIT + 1, false],
    [150.5, false],
    [Number.NaN, false],
    ['150', false],
  ])('takes %s as a node limit an install may set: %s', (value, ok) => {
    expect(isNodeLimit(value)).toBe(ok)
  })
})
