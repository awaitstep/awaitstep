import { useCallback, useMemo, useState } from 'react'
import { findEntryNodeId } from '../../lib/build-ir'
import {
  isTriggerNodeId,
  splitTriggerChanges,
  triggerFlowNode,
} from '../../lib/trigger/trigger-view'
import { useDrawableNodes } from '../../hooks/use-drawable-nodes'
import { useShallow } from 'zustand/react/shallow'
import { useWorkflowStore } from '../../stores/workflow-store'

/** The nodes to draw: the graph's, with the Trigger node above its entry. */
export function useTriggerOnCanvas() {
  const { nodes, edges, trigger, selectedNodeId, readOnly, onNodesChange, setTrigger, selectNode } =
    useWorkflowStore(
      useShallow((s) => ({
        nodes: s.nodes,
        edges: s.edges,
        trigger: s.trigger,
        selectedNodeId: s.selectedNodeId,
        readOnly: s.readOnly,
        onNodesChange: s.onNodesChange,
        setTrigger: s.setTrigger,
        selectNode: s.selectNode,
      })),
    )
  // The Trigger node is drawn above the entry; the graph itself never holds it.
  const entryId = useMemo(() => findEntryNodeId(nodes, edges), [nodes, edges])
  const triggerSelected = isTriggerNodeId(selectedNodeId)
  const [triggerMeasured, setTriggerMeasured] = useState<{ width: number; height: number }>()
  const entryNode = nodes.find((node) => node.id === entryId)
  const entryX = entryNode?.position.x
  const entryY = entryNode?.position.y
  // Rebuilt only when what it shows moves, not on every graph change.
  const triggerNode = useMemo(
    () =>
      // With no steps there is nothing for it to start: the canvas asks for the first one.
      trigger && entryId
        ? triggerFlowNode(
            trigger,
            entryX === undefined || entryY === undefined ? null : { x: entryX, y: entryY },
            triggerSelected,
            triggerMeasured,
          )
        : null,
    [trigger, entryId, entryX, entryY, triggerSelected, triggerMeasured],
  )
  const graphNodes = useMemo(
    () => (triggerNode ? [triggerNode, ...nodes] : nodes),
    [triggerNode, nodes],
  )
  // Only the nodes in view are drawn; the rest carry an assumed size, so
  // React Flow can still fit the view to them and draw their edges.
  const { nodes: shownNodes, recordSizes } = useDrawableNodes(graphNodes)

  const handleNodesChange = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      recordSizes(changes)
      const { graph, removed, measured } = splitTriggerChanges(changes)
      if (measured) setTriggerMeasured(measured)
      if (removed && !readOnly) {
        setTrigger(null)
        if (isTriggerNodeId(useWorkflowStore.getState().selectedNodeId)) selectNode(null)
      }
      if (graph.length > 0) onNodesChange(graph)
    },
    [recordSizes, onNodesChange, readOnly, setTrigger, selectNode],
  )

  return { entryId, shownNodes, handleNodesChange }
}
