import { describe, it, expect } from 'vitest'
import type { Edge } from '@xyflow/react'
import type { WorkflowNode } from '@awaitstep/ir'
import { simulateWorkflow } from '../simulate-workflow'
import type { FlowNode } from '../../stores/workflow-store'

function makeFlowNode(irNode: WorkflowNode): FlowNode {
  return {
    id: irNode.id,
    type: irNode.type,
    position: irNode.position ?? { x: 0, y: 0 },
    data: { irNode },
  }
}

function makeStepNode(id: string, name?: string): FlowNode {
  return makeFlowNode({
    id,
    type: 'step',
    name: name ?? `Step ${id}`,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data: { code: 'return { ok: true };' },
  })
}

function makeEdge(source: string, target: string, label?: string): Edge {
  return { id: `${source}-${target}`, source, target, ...(label ? { label } : {}) }
}

function makeNode(
  id: string,
  type: string,
  name: string,
  data: Record<string, unknown> = {},
): FlowNode {
  return makeFlowNode({
    id,
    type,
    name,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data,
  })
}

function makeBranchNode(): FlowNode {
  return makeNode('b1', 'branch', 'Check', {
    branches: [
      { label: 'yes', condition: 'true' },
      { label: 'no', condition: '' },
    ],
  })
}

describe('simulateWorkflow', () => {
  it('reports an issue and no paths for an empty workflow', () => {
    const result = simulateWorkflow([], [])
    expect(result.paths).toHaveLength(0)
    expect(result.issues).toContainEqual(
      expect.objectContaining({ message: 'The workflow is empty. Add a node to start.' }),
    )
    expect(result.status).toBe('has-issues')
  })

  it('walks a linear workflow as one completed path', () => {
    const nodes = [makeStepNode('a'), makeStepNode('b'), makeStepNode('c')]
    const edges = [makeEdge('a', 'b'), makeEdge('b', 'c')]
    const result = simulateWorkflow(nodes, edges)
    expect(result.paths).toHaveLength(1)
    expect(result.paths[0]!.steps).toHaveLength(3)
    expect(result.paths[0]!.completed).toBe(true)
    expect(result.nodesVisited).toBe(3)
    expect(result.unreachedNodeIds).toHaveLength(0)
  })

  it('produces one path per branch arm', () => {
    const nodes = [
      makeBranchNode(),
      makeStepNode('t1', 'Yes Target'),
      makeStepNode('t2', 'No Target'),
    ]
    const edges = [makeEdge('b1', 't1', 'yes'), makeEdge('b1', 't2', 'no')]
    const result = simulateWorkflow(nodes, edges)
    expect(result.paths).toHaveLength(2)
    expect(result.paths.every((p) => p.completed)).toBe(true)
  })

  it('keeps the branch arms in order, each path labelled with its arm', () => {
    const nodes = [
      makeBranchNode(),
      makeStepNode('t1', 'Yes Target'),
      makeStepNode('t2', 'No Target'),
      makeStepNode('end', 'End'),
    ]
    const edges = [
      makeEdge('b1', 't1', 'yes'),
      makeEdge('b1', 't2', 'no'),
      makeEdge('t1', 'end'),
      makeEdge('t2', 'end'),
    ]
    const result = simulateWorkflow(nodes, edges)
    expect(result.paths.map((p) => [p.label, p.steps.map((step) => step.index)])).toEqual([
      ['Check → [yes] → Yes Target → End', [0, 1, 2]],
      ['Check → [no] → No Target → End', [0, 1, 2]],
    ])
  })

  it('walks a 20,000-node chain without running out of stack', () => {
    const nodes = Array.from({ length: 20_000 }, (_, i) => makeStepNode(`n${i}`))
    const edges = nodes.slice(1).map((node, i) => makeEdge(`n${i}`, node.id))
    const result = simulateWorkflow(nodes, edges)
    expect(result.paths).toHaveLength(1)
    expect(result.paths[0]!.steps).toHaveLength(20_000)
  })

  it('treats parallel forks as one path with every fork reached', () => {
    const nodes = [makeNode('p1', 'parallel', 'Fan Out'), makeStepNode('t1'), makeStepNode('t2')]
    const edges = [makeEdge('p1', 't1'), makeEdge('p1', 't2')]
    const result = simulateWorkflow(nodes, edges)
    expect(result.paths).toHaveLength(1)
    expect(result.unreachedNodeIds).toHaveLength(0)
  })

  it.each([
    [
      'a branch',
      makeBranchNode(),
      'Branch "Check" has no connections out. Connect it or remove it.',
    ],
    [
      'a parallel',
      makeNode('p1', 'parallel', 'Fan Out'),
      'Parallel "Fan Out" has no connections out. Connect the nodes to run at the same time.',
    ],
  ])('reports %s with no connections out', (_name, node, message) => {
    const result = simulateWorkflow([node], [])
    expect(result.issues).toContainEqual(expect.objectContaining({ message }))
  })

  it('stops a path that loops back on itself and reports it', () => {
    const nodes = [makeStepNode('a'), makeStepNode('b')]
    const edges = [makeEdge('a', 'b'), makeEdge('b', 'a')]
    const result = simulateWorkflow(nodes, edges)
    expect(result.issues).toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('loops back on itself') }),
    )
    expect(result.paths[0]!.completed).toBe(false)
  })

  it('lists a disconnected node as unreached and reports it', () => {
    const nodes = [makeStepNode('a'), makeStepNode('b'), makeStepNode('c')]
    const edges = [makeEdge('a', 'b')]
    const result = simulateWorkflow(nodes, edges)
    expect(result.unreachedNodeIds).toContain('c')
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        nodeId: 'c',
        message: '"Step c" isn’t connected to the rest of the workflow. Connect it or remove it.',
      }),
    )
  })

  it.each([
    ['a step', makeStepNode('a'), 'executed'],
    ['a sleep', makeNode('s1', 'sleep', 'Wait', { duration: '10 seconds' }), 'skipped-instant'],
    [
      'a sleep until',
      makeNode('s1', 'sleep_until', 'Wait', { timestamp: '2026-06-01T00:00:00Z' }),
      'skipped-instant',
    ],
    [
      'an http request',
      makeNode('h1', 'http_request', 'Fetch', { url: 'https://api.example.com', method: 'POST' }),
      'executed',
    ],
    [
      'a wait for event',
      makeNode('w1', 'wait_for_event', 'Wait', { eventType: 'my-event' }),
      'event-received',
    ],
  ])('simulates %s as %s', (_name, node, status) => {
    const result = simulateWorkflow([node], [])
    expect(result.paths[0]!.steps[0]!.status).toBe(status)
  })

  it('follows both ways out of a wait: the event came, and it timed out', () => {
    const nodes = [
      makeNode('w', 'wait_for_event', 'Wait', { eventType: 'paid', timeout: '3 days' }),
      makeStepNode('ship', 'Ship'),
      makeStepNode('remind', 'Remind'),
      makeStepNode('end', 'End'),
    ]
    const edges = [
      makeEdge('w', 'remind', 'onTimeout'),
      makeEdge('w', 'ship', 'onEvent'),
      makeEdge('ship', 'end'),
      makeEdge('remind', 'end'),
    ]
    const result = simulateWorkflow(nodes, edges)
    expect(result.paths.map((p) => p.label)).toEqual([
      'Wait → [onEvent] → Ship → End',
      'Wait → [onTimeout] → Remind → End',
    ])
    expect(result.paths.map((p) => p.steps[0]!.status)).toEqual(['event-received', 'timed-out'])
    expect(result.issues).toEqual([])
  })
})
