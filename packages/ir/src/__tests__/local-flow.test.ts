import { describe, expect, it } from 'vitest'
import { edgesOfFlow, flowOf, sameFlowEdges, type FlowEdge, type FlowNode } from '../local-flow.js'

const node = (id: string, type = 'step'): FlowNode => ({ id, type, name: id })
const edge = (source: string, target: string, label?: string): FlowEdge => ({
  source,
  target,
  ...(label !== undefined && { label }),
})

interface Case {
  nodes: FlowNode[]
  edges: FlowEdge[]
}

const CASES: Record<string, Case> = {
  'a chain': {
    nodes: [node('a'), node('b'), node('c')],
    edges: [edge('a', 'b'), edge('b', 'c')],
  },
  'a branch whose paths meet again': {
    nodes: [node('a', 'branch'), node('yes'), node('no'), node('after')],
    edges: [
      edge('a', 'yes', 'yes'),
      edge('a', 'no', 'no'),
      edge('yes', 'after'),
      edge('no', 'after'),
    ],
  },
  'a branch path that leads straight to where they meet': {
    nodes: [node('a', 'branch'), node('yes'), node('after')],
    edges: [edge('a', 'yes', 'yes'), edge('a', 'after', 'no'), edge('yes', 'after')],
  },
  'a path that stops short inside a branch that goes on': {
    nodes: [
      node('outer', 'branch'),
      node('inner', 'branch'),
      node('stop'),
      node('go'),
      node('other'),
      node('after'),
    ],
    edges: [
      edge('outer', 'inner', 'one'),
      edge('outer', 'other', 'two'),
      edge('inner', 'stop', 'x'),
      edge('inner', 'go', 'y'),
      edge('go', 'after'),
      edge('other', 'after'),
    ],
  },
  'a loop with a branch in its body, then more': {
    nodes: [node('each', 'loop'), node('check', 'branch'), node('big'), node('small'), node('end')],
    edges: [
      edge('each', 'check', 'body'),
      edge('check', 'big', 'big'),
      edge('check', 'small', 'small'),
      edge('each', 'end', 'then'),
    ],
  },
  'parallel paths with no names, met without a then': {
    nodes: [node('all', 'parallel'), node('one'), node('two'), node('after')],
    edges: [edge('all', 'one'), edge('all', 'two'), edge('one', 'after'), edge('two', 'after')],
  },
  'a try with catch and finally, and a wait that goes on unlabelled': {
    nodes: [
      node('guard', 'try_catch'),
      node('do'),
      node('fix'),
      node('tidy'),
      node('wait', 'wait_for_event'),
      node('last'),
    ],
    edges: [
      edge('guard', 'do', 'try'),
      edge('guard', 'fix', 'catch'),
      edge('guard', 'tidy', 'finally'),
      edge('guard', 'wait', 'then'),
      edge('wait', 'last'),
    ],
  },
  'a labelled connection out of a plain node': {
    nodes: [node('a'), node('b')],
    edges: [edge('a', 'b', 'next')],
  },
}

describe('a graph as a list', () => {
  it.each(Object.entries(CASES))('holds %s, connection for connection', (_name, graph) => {
    const written = flowOf({ entry: graph.nodes[0]!.id, ...graph })
    expect(written).toMatchObject({ ok: true })
    if (!written.ok) return
    const types = new Map(graph.nodes.map((one) => [one.id, one.type]))
    const back = edgesOfFlow(written.flow, (id) => types.get(id))
    expect(back.entry).toBe(graph.nodes[0]!.id)
    expect(sameFlowEdges(back.edges, graph.edges)).toBe(true)
  })

  it.each([
    [
      'a node two separate paths lead into',
      {
        nodes: [node('a', 'parallel'), node('b'), node('c'), node('d')],
        edges: [
          edge('a', 'b', 'x'),
          edge('a', 'c', 'y'),
          edge('b', 'd'),
          edge('a', 'd', 'then'),
          edge('c', 'b'),
        ],
      },
    ],
    ['a node nothing leads to', { nodes: [node('a'), node('b')], edges: [] }],
    [
      'a plain node with two ways on',
      { nodes: [node('a'), node('b'), node('c')], edges: [edge('a', 'b'), edge('a', 'c')] },
    ],
    ['a connection to a node that is gone', { nodes: [node('a')], edges: [edge('a', 'gone')] }],
  ])('refuses %s, and never writes it differently', (_name, graph) => {
    expect(flowOf({ entry: 'a', ...graph })).toMatchObject({ ok: false })
  })
})
