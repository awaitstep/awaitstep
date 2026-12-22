import type { RefObject } from 'react'
import type { ReactFlowInstance } from '@xyflow/react'
import { useAppShortcuts } from '../../hooks/use-app-shortcuts'
import {
  clearSelectionChanges,
  escapeOutcome,
  selectAllChanges,
} from '../../lib/canvas/selection-keys'
import { useWorkflowStore, type FlowNode } from '../../stores/workflow-store'
import { FIT_VIEW_OPTIONS, VIEW_DURATION_MS } from './canvas-viewport'
import { canLeaveSelectedNode } from './leave-guard'

/** The canvas's keys for selecting and for moving the view. */
export function useCanvasShortcuts(
  reactFlowInstance: RefObject<ReactFlowInstance<FlowNode> | null>,
) {
  const selectNode = useWorkflowStore((s) => s.selectNode)
  const selectEdge = useWorkflowStore((s) => s.selectEdge)

  function handleSelectAll() {
    const { nodes: current, onNodesChange: apply } = useWorkflowStore.getState()
    const changes = selectAllChanges(current)
    if (changes.length > 0) apply(changes)
  }

  // Declines with nothing to let go of, so Esc stays with whoever else wants it.
  function handleClearSelection() {
    const {
      nodes: current,
      onNodesChange: apply,
      selectedNodeId: open,
      selectedEdgeId,
    } = useWorkflowStore.getState()
    const changes = clearSelectionChanges(current)
    const outcome = escapeOutcome({
      selectedSteps: changes.length,
      openStep: !!open,
      selectedEdge: !!selectedEdgeId,
      // As a click on the pane: a step with errors stays open, and says why.
      canLeave: () => canLeaveSelectedNode(null),
    })
    if (outcome === 'decline') return false
    if (outcome === 'stay') return
    if (changes.length > 0) apply(changes)
    if (open) selectNode(null)
    if (selectedEdgeId) selectEdge(null)
  }

  function handleFit() {
    void reactFlowInstance.current?.fitView({ ...FIT_VIEW_OPTIONS, duration: VIEW_DURATION_MS })
  }

  function handleZoomIn() {
    void reactFlowInstance.current?.zoomIn({ duration: VIEW_DURATION_MS })
  }

  function handleZoomOut() {
    void reactFlowInstance.current?.zoomOut({ duration: VIEW_DURATION_MS })
  }

  function handleZoomReset() {
    void reactFlowInstance.current?.zoomTo(1, { duration: VIEW_DURATION_MS })
  }

  useAppShortcuts('canvas', {
    canvasSelectAll: handleSelectAll,
    canvasDeselect: handleClearSelection,
    canvasFit: handleFit,
    canvasZoomIn: handleZoomIn,
    canvasZoomOut: handleZoomOut,
    canvasZoomReset: handleZoomReset,
  })

  return { handleFit }
}
