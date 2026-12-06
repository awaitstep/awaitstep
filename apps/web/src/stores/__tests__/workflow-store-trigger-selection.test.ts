import { describe, expect, it } from 'vitest'
import { TRIGGER_NODE_ID } from '../../lib/trigger/trigger-view'
import { clearWorkflowHistory, undoWorkflowEdit, useWorkflowStore } from '../workflow-store'

const node = (id: string, x: number) => ({
  id,
  type: 'step',
  position: { x, y: 0 },
  data: {
    irNode: { id, type: 'step', name: id, position: { x, y: 0 }, version: '1.0.0', data: {} },
  },
})

describe('the Trigger node selection on the canvas', () => {
  it('survives undoing an unrelated edit while the node is still there', () => {
    useWorkflowStore.setState({
      nodes: [node('a', 0), node('b', 300)],
      edges: [],
      trigger: { inputs: [], http: { method: 'POST' } },
      selectedNodeId: TRIGGER_NODE_ID,
      readOnly: false,
      isDirty: false,
    } as never)
    clearWorkflowHistory()
    useWorkflowStore.getState().onConnect({
      source: 'a',
      target: 'b',
      sourceHandle: null,
      targetHandle: null,
    })
    undoWorkflowEdit()
    expect(useWorkflowStore.getState().selectedNodeId).toBe(TRIGGER_NODE_ID)
  })
})
