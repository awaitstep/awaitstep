import { useCallback, useState, type RefObject } from 'react'
import type { ReactFlowInstance } from '@xyflow/react'
import type { NodeType } from '@awaitstep/ir'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import { findNearestEdge } from '../../lib/edge-proximity'
import { useWorkflowStore, type FlowNode } from '../../stores/workflow-store'

/** Dragging a node from the list: the line it would join lights up, and a drop there goes into it. */
export function useCanvasDrop(reactFlowInstance: RefObject<ReactFlowInstance<FlowNode> | null>) {
  const nodes = useWorkflowStore((s) => s.nodes)
  const edges = useWorkflowStore((s) => s.edges)
  const addNode = useWorkflowStore((s) => s.addNode)
  const insertNodeOnEdge = useWorkflowStore((s) => s.insertNodeOnEdge)
  const { registry } = useNodeRegistry()
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null)

  const onDragOver = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'

      if (!reactFlowInstance.current) return
      const position = reactFlowInstance.current.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      })
      const result = findNearestEdge(position, edges, nodes)
      setHoveredEdgeId(result?.edge.id ?? null)
    },
    [reactFlowInstance, edges, nodes],
  )

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault()
      setHoveredEdgeId(null)
      const type = event.dataTransfer.getData('application/awaitstep-node-type') as NodeType
      if (!type || !reactFlowInstance.current) return
      const position = reactFlowInstance.current.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      })

      const nearest = findNearestEdge(position, edges, nodes)
      if (nearest) {
        insertNodeOnEdge(type, position, nearest.edge.id, registry)
      } else {
        addNode(type, position, registry)
      }
    },
    [reactFlowInstance, addNode, insertNodeOnEdge, edges, nodes, registry],
  )

  const onDragLeave = useCallback(() => {
    setHoveredEdgeId(null)
  }, [])

  return { hoveredEdgeId, onDragOver, onDrop, onDragLeave }
}
