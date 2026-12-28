// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useWorkflowStore, type FlowNode } from '../../../stores/workflow-store'
import { EdgeInsert } from '../edge-insert'
import { selectEdgeIfAllowed } from '../leave-guard'

vi.mock('../../../contexts/node-registry-context', () => ({
  useNodeRegistry: () => ({ registry: new Map() }),
}))
vi.mock('../node-insert-list', () => ({ NodeInsertList: () => null }))
vi.mock('../../../lib/action-toast', () => ({ actionToast: { error: vi.fn() } }))

function step(id: string, name: string): FlowNode {
  const position = { x: 0, y: 0 }
  const irNode = { id, name, type: 'step', version: '1.0.0', provider: 'cloudflare', position }
  return { id, type: 'step', position, data: { irNode: { ...irNode, data: { code: 'return 1' } } } }
}

function select(name: string) {
  useWorkflowStore.setState({
    nodes: [step('a', name)],
    selectedNodeId: 'a',
    selectedEdgeId: null,
  })
}

beforeEach(() => useWorkflowStore.getState().reset())
afterEach(cleanup)

describe('pressing a line', () => {
  it('keeps a step with a problem selected', () => {
    select('')
    selectEdgeIfAllowed('line')
    expect(useWorkflowStore.getState()).toMatchObject({ selectedNodeId: 'a', selectedEdgeId: null })
  })

  it('selects the line when the step can be left', () => {
    select('Load order')
    selectEdgeIfAllowed('line')
    expect(useWorkflowStore.getState()).toMatchObject({
      selectedNodeId: null,
      selectedEdgeId: 'line',
    })
  })
})

describe('the + on a line', () => {
  it('does not press the line under it, by click or by key', () => {
    const onLine = vi.fn()
    render(
      <div onClick={onLine} onKeyDown={onLine}>
        <EdgeInsert edgeId="line" source="a" target="b" x={0} y={0} />
      </div>,
    )
    const plus = screen.getByRole('button', { name: /Add a node after/ })
    fireEvent.keyDown(plus, { key: 'Enter' })
    fireEvent.keyDown(plus, { key: ' ' })
    fireEvent.click(plus)
    expect(onLine).not.toHaveBeenCalled()
  })
})
