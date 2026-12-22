import { useMemo, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { arrowMarker, edgeColor, flowingEdgeIds, runningNodeIds } from '../../lib/canvas/edge-flow'
import { withEdgeSides } from '../../lib/canvas/node-sides'
import { reuseUnchanged } from '../../lib/canvas/stable-edges'
import { buildContainerEdgeColors } from '../../lib/container-edge-colors'
import { TRIGGER_NODE_ID, isTriggerNodeId, triggerEdge } from '../../lib/trigger/trigger-view'
import { useRunOverlayStore } from '../../stores/run-overlay-store'
import { useWorkflowStore } from '../../stores/workflow-store'

interface StyledEdgesInput {
  /** The step the trigger's own line leads to. */
  entryId: string
  hoveredEdgeId: string | null
  hoveredNodeId: string | null
}

/** The lines as drawn: their sides, colours and arrows, and the ones shown moving. */
export function useStyledEdges({ entryId, hoveredEdgeId, hoveredNodeId }: StyledEdgesInput) {
  const { nodes, edges, trigger, selectedEdgeId, selectedNodeId } = useWorkflowStore(
    useShallow((s) => ({
      nodes: s.nodes,
      edges: s.edges,
      trigger: s.trigger,
      selectedEdgeId: s.selectedEdgeId,
      selectedNodeId: s.selectedNodeId,
    })),
  )
  const triggerSelected = isTriggerNodeId(selectedNodeId)
  const runOverlay = useRunOverlayStore(
    useShallow((s) => ({ active: s.active, nodeStatuses: s.nodeStatuses })),
  )
  const running = useMemo(
    () => runningNodeIds(runOverlay.active, runOverlay.nodeStatuses),
    [runOverlay.active, runOverlay.nodeStatuses],
  )

  // Container edge colors only depend on graph topology (node types + edge connections).
  // Position drags change node references but not edge references — use edges array
  // identity as the primary cache key to avoid any work on drag frames.
  const prevEdgesRef = useRef<typeof edges | null>(null)
  const prevColorsRef = useRef<Map<string, string>>(new Map())

  const containerEdgeColors = useMemo(() => {
    // Edges array reference only changes on add/remove/label change — not position drags.
    // If edges haven't changed, skip entirely (zero work on drag frames).
    if (prevEdgesRef.current === edges) return prevColorsRef.current

    const colors = buildContainerEdgeColors(nodes, edges)
    prevEdgesRef.current = edges
    prevColorsRef.current = colors
    return colors
  }, [nodes, edges])

  // Each edge joins the sides a person dragged it between, or else the ones
  // its two nodes' positions call for (board 31b), worked out on every
  // render so an unpinned edge follows a drag live.
  const prevStyledRef = useRef<typeof edges>([])
  // Each link points at its target, and the links around the node in focus
  // (or into a running step) show dashes moving the way the run goes.
  return useMemo(() => {
    // No mouseleave fires for a node deleted under the pointer, so a hovered
    // id counts only while its node is there (an undo brings the id back).
    const hovered =
      hoveredNodeId && nodes.some((n) => n.id === hoveredNodeId) ? hoveredNodeId : null
    const flowing = flowingEdgeIds(edges, [selectedNodeId, hovered], running)
    const next = withEdgeSides(nodes, edges).map((e) => {
      const hovered = e.id === hoveredEdgeId
      const selected = e.id === selectedEdgeId
      const containerColor = containerEdgeColors.get(e.id)
      const markerEnd = arrowMarker(edgeColor({ highlighted: hovered || selected, containerColor }))
      const animated = flowing.has(e.id)
      if (!hovered && !selected && !containerColor) return { ...e, markerEnd, animated }
      return {
        ...e,
        markerEnd,
        animated,
        data: {
          ...e.data,
          ...(hovered && { hovered: true }),
          ...(selected && { selected: true }),
          ...(containerColor && { containerColor }),
        },
      }
    })
    const toEntry = trigger ? triggerEdge(entryId) : null
    if (toEntry) {
      const flowingIn = triggerSelected || hoveredNodeId === TRIGGER_NODE_ID
      next.unshift({
        ...toEntry,
        markerEnd: arrowMarker(edgeColor({ highlighted: false })),
        animated: flowingIn,
      })
    }
    const stable = reuseUnchanged(prevStyledRef.current, next)
    prevStyledRef.current = stable
    return stable
  }, [
    nodes,
    edges,
    hoveredEdgeId,
    selectedEdgeId,
    selectedNodeId,
    hoveredNodeId,
    running,
    containerEdgeColors,
    trigger,
    entryId,
    triggerSelected,
  ])
}
