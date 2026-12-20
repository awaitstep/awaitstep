import { describe, expect, it } from 'vitest'
import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { inlineJumpProblems, jumpsToOuterLoop } from '../inline-jumps.js'

function node(id: string, type: string, data: Record<string, unknown> = {}): WorkflowNode {
  return { id, type, name: id, version: '1.0.0', provider: 'cloudflare', data }
}
const skip = (id: string) => node(id, 'step', { code: 'if (row === 2) continue', inline: true })
const step = (id: string) => node(id, 'step', { code: 'return 1' })
const each = node('each', 'loop', { loopType: 'forEach', collection: '[1, 2]', itemVar: 'row' })
const gate = node('gate', 'branch', {
  branches: [
    { label: 'a', condition: 'row > 1' },
    { label: 'b', condition: '' },
  ],
})
const fan = node('fan', 'parallel')
const edge = (source: string, target: string, label?: string) => ({
  id: `${source}-${target}`,
  source,
  target,
  ...(label && { label }),
})
const graph = (nodes: WorkflowNode[], edges: WorkflowIR['edges']): WorkflowIR =>
  ({ metadata: {}, nodes, edges, entryNodeId: nodes[0]!.id }) as unknown as WorkflowIR

describe('inlineJumpProblems', () => {
  it.each([
    [
      'after the paths of a branch in a loop join',
      graph(
        [each, gate, step('a'), step('b'), skip('j')],
        [
          edge('each', 'gate', 'body'),
          edge('gate', 'a', 'a'),
          edge('gate', 'b', 'b'),
          edge('a', 'j'),
          edge('b', 'j'),
        ],
      ),
    ],
    [
      'in a parallel’s path in a loop',
      graph(
        [each, fan, skip('j'), step('c')],
        [edge('each', 'fan', 'body'), edge('fan', 'j'), edge('fan', 'c')],
      ),
    ],
    ['outside any loop', graph([step('s'), skip('j')], [edge('s', 'j')])],
  ])('refuses an inline break or continue %s', (_where, ir) => {
    expect(inlineJumpProblems(ir).map((problem) => problem.nodeId)).toEqual(['j'])
  })

  it.each([
    ['straight in a loop’s body', graph([each, skip('j')], [edge('each', 'j', 'body')])],
    [
      'in one arm of a branch in a loop',
      graph(
        [each, gate, skip('j'), step('b')],
        [edge('each', 'gate', 'body'), edge('gate', 'j', 'a'), edge('gate', 'b', 'b')],
      ),
    ],
  ])('accepts one %s', (_where, ir) => {
    expect(inlineJumpProblems(ir)).toEqual([])
  })
})

describe('jumpsToOuterLoop', () => {
  it.each([
    ['if (done) break', true],
    ['continue;', true],
    ['for (const x of xs) { if (x) break }', false],
    ['switch (k) { case 1: break }', false],
    ['const s = "break"; // continue', false],
    ['const o = { break: 1, continue: 2 }; o.break', false],
  ])('reads %s as %s', (code, jumps) => {
    expect(jumpsToOuterLoop(code)).toBe(jumps)
  })
})
