import { describe, expect, it } from 'vitest'
import type { NodeChange } from '@xyflow/react'
import type { FlowNode } from '../../../stores/workflow-store'
import {
  TRIGGER_NODE_ID,
  splitTriggerChanges,
  triggerEdge,
  triggerFlowNode,
  triggerSummary,
  triggerView,
} from '../trigger-view'

describe('the Trigger node on the canvas', () => {
  it.each([
    [{ inputs: [], http: { method: 'POST' } }, 'POST'],
    [
      {
        inputs: [{ name: 'a', type: 'string' }],
        http: { method: 'GET' },
        schedules: ['0 9 * * *'],
      },
      'GET · 1 input · 1 schedule',
    ],
    [{ inputs: [], schedules: ['0 9 * * *', '0 10 * * *'] }, 'No HTTP · 2 schedules'],
  ] as const)('sums up %j as %s', (trigger, summary) => {
    expect(triggerSummary(trigger as never)).toBe(summary)
  })

  it('sits above the entry node and joins it', () => {
    const node = triggerFlowNode({ inputs: [] }, { x: 40, y: 300 }, false, {
      width: 220,
      height: 80,
    })
    expect(node.position).toEqual({ x: 40, y: 180 })
    expect(node.measured).toEqual({ width: 220, height: 80 })
    expect(node.draggable).toBe(false)
    expect(triggerEdge('a')).toMatchObject({ source: TRIGGER_NODE_ID, target: 'a' })
    expect(triggerEdge('')).toBeNull()
  })

  it('keeps the view node out of the graph, and reads its removal as removing the trigger', () => {
    const changes: NodeChange<FlowNode>[] = [
      { type: 'select', id: TRIGGER_NODE_ID, selected: true },
      { type: 'dimensions', id: TRIGGER_NODE_ID, dimensions: { width: 220, height: 80 } },
      { type: 'remove', id: TRIGGER_NODE_ID },
      { type: 'remove', id: 'a' },
    ]
    const split = splitTriggerChanges(changes)
    expect(split.removed).toBe(true)
    expect(split.measured).toEqual({ width: 220, height: 80 })
    expect(split.graph).toEqual([{ type: 'remove', id: 'a' }])
  })
})

describe('the Trigger node in a read-only preview', () => {
  const step = (id: string, y: number) =>
    ({ id, type: 'step', position: { x: 40, y }, data: {} }) as unknown as FlowNode

  it('sits above the entry, joined to it', () => {
    const view = triggerView(
      { inputs: [], http: { method: 'POST' } },
      [step('b', 200), step('a', 100)],
      [{ source: 'a', target: 'b' }],
    )
    expect(view?.node).toMatchObject({ id: TRIGGER_NODE_ID, position: { x: 40, y: -20 } })
    expect(view?.edge).toMatchObject({ source: TRIGGER_NODE_ID, target: 'a' })
  })

  it('is absent without a trigger', () => {
    expect(triggerView(undefined, [step('a', 0)], [])).toBeNull()
  })
})
