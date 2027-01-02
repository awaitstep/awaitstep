import { describe, expect, it } from 'vitest'
import type { WorkflowNode } from '@awaitstep/ir'
import { graphOnScreen } from '../../build-ir'
import { loopItemProblem } from '../node-problems'

const node = (id: string, type: string, name: string, data: Record<string, unknown>) => ({
  data: {
    irNode: {
      id,
      type,
      name,
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data,
    } as WorkflowNode,
  },
})

const graph = (itemVar: string, back = false) =>
  graphOnScreen(
    [
      node('a', 'step', 'order', { code: 'return { items: [1] }' }),
      node('b', 'loop', 'Each order', {
        loopType: 'forEach',
        collection: '{{order.items}}',
        itemVar,
      }),
    ],
    [
      { id: 'e', source: 'a', target: 'b' },
      ...(back ? [{ id: 'f', source: 'b', target: 'a' }] : []),
    ],
    'workflow',
    'lowercase',
  )

describe('a loop item in the loop’s settings', () => {
  it('is marked when it has the name of the step its collection reads', () => {
    expect(loopItemProblem(graph('order'), 'b')).toEqual([
      { field: 'itemVar', message: expect.stringContaining('which its collection reads') },
    ])
    expect(loopItemProblem(graph('line'), 'b')).toEqual([])
    expect(loopItemProblem(graph('order'), 'a')).toEqual([])
  })

  it('is read in a graph with a cycle without throwing', () => {
    expect(() => loopItemProblem(graph('order', true), 'b')).not.toThrow()
  })
})
