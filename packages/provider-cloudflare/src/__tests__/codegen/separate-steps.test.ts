import { describe, it, expect } from 'vitest'
import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { workflowSource } from './bundle-source.js'
import { generateWorkflowBundle } from '../../codegen/generate.js'

function step(id: string, code: string, data: Record<string, unknown> = {}): WorkflowNode {
  return {
    id,
    type: 'step',
    name: `Node ${id}`,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data: { code, ...data },
  }
}

function chain(nodes: WorkflowNode[]): WorkflowIR {
  return {
    metadata: { name: 'Chain', version: 1, createdAt: '', updatedAt: '' },
    entryNodeId: nodes[0]!.id,
    nodes,
    edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: nodes[i]!.id, target: n.id })),
  }
}

// Adjacent plain steps joined by one plain edge: the shape that used to be
// merged into one durable step under the first node's label.
const plainChain = (data: Record<string, unknown> = {}) =>
  chain([
    step('a', 'return 1;', data),
    step('b', 'return Node_a + 1;', data),
    step('c', 'console.log(Node_b);', data),
  ])

describe('every plain step node is its own durable step', () => {
  it('emits one flow.step per node in a straight chain', () => {
    const source = workflowSource(generateWorkflowBundle(plainChain()))
    expect(source.match(/flow\.step\(/g)).toHaveLength(3)
    for (const label of ['Node a (a)', 'Node b (b)', 'Node c (c)']) {
      expect(source).toContain(`flow.step("${label}"`)
    }
    // Values flow between steps as stored step returns, not callback locals.
    expect(source).toContain('const Node_a = await flow.step("Node a (a)"')
    expect(source).toContain('const Node_b = await flow.step("Node b (b)"')
  })

  it('gives every node its own label in the manifest', () => {
    const { manifest } = generateWorkflowBundle(plainChain())
    expect(manifest?.steps).toEqual([
      expect.objectContaining({ nodeId: 'a', stepName: 'Node a (a)', kind: 'do' }),
      expect.objectContaining({ nodeId: 'b', stepName: 'Node b (b)', kind: 'do' }),
      expect.objectContaining({ nodeId: 'c', stepName: 'Node c (c)', kind: 'do' }),
    ])
    for (const entry of manifest!.steps) expect(entry).not.toHaveProperty('coalescedInto')
  })

  it.each([true, false])('ignores a saved coalesce: %s on node data', (coalesce) => {
    const plain = generateWorkflowBundle(plainChain())
    const flagged = generateWorkflowBundle(plainChain({ coalesce }))
    expect(workflowSource(flagged)).toBe(workflowSource(plain))
    expect(flagged.manifest?.steps).toEqual(plain.manifest?.steps)
  })
})
