import { fallbackPosition } from '../../lib/hydrate-workflow'
import { useEffect, useMemo } from 'react'
import {
  Panel,
  ReactFlow,
  useReactFlow,
  Background,
  BackgroundVariant,
  type NodeTypes,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { ItemNodes, WorkflowNode, Edge as IREdge } from '@awaitstep/ir'
import { nodeTypes } from '../canvas/nodes'
import { pinnedHandles, withEdgeSides } from '../../lib/canvas/node-sides'
import { flowingEdgeIds, runningNodeIds, withFlow } from '../../lib/canvas/edge-flow'
import { LabeledEdge } from '../canvas/labeled-edge'
import { toFlowType, type FlowNode } from '../../stores/workflow-store'
import { useRunOverlayStore, type StepStatus } from '../../stores/run-overlay-store'
import { NodeRegistryProvider } from '../../contexts/node-registry-context'
import { Maximize, Minus, Plus } from 'lucide-react'
import { ControlButton, ControlGroup } from '../canvas/canvas-control-button'
import { TooltipProvider } from '../ui/tooltip'
import { useDrawableNodes } from '../../hooks/use-drawable-nodes'

const edgeTypes = { smoothstep: LabeledEdge }
const RUN_EDGE_COLOR = 'oklch(0.5 0 0)'
// Fitting never zooms past 100%, as on the editor canvas.
const FIT_VIEW_OPTIONS = { maxZoom: 1 }

interface RunCanvasPreviewProps {
  /** The run's workflow: its marketplace and Library nodes draw with their own icons. */
  workflowId?: string
  ir: string
  /** What its marketplace and Library nodes are, already read: nothing is fetched for them. */
  nodes?: ItemNodes
  /** Per-node run status; node chrome reads it through the overlay store. */
  nodeStatuses?: Record<string, StepStatus>
  /** The node drawn as selected. */
  selectedId?: string
  onPickNode: (nodeId: string) => void
}

export function RunCanvasPreview({
  workflowId,
  ir,
  nodes: given,
  nodeStatuses,
  selectedId,
  onPickNode,
}: RunCanvasPreviewProps) {
  const setOverlay = useRunOverlayStore((s) => s.setOverlay)
  const clearOverlay = useRunOverlayStore((s) => s.clearOverlay)

  // The overlay store is global (NodeBase subscribes to it for every canvas),
  // so it is owned for exactly the lifetime of this preview.
  useEffect(() => {
    if (nodeStatuses) setOverlay(nodeStatuses)
    return () => clearOverlay()
  }, [nodeStatuses, setOverlay, clearOverlay])

  const { nodes, edges } = useMemo(() => {
    try {
      const parsed = JSON.parse(ir) as { nodes: WorkflowNode[]; edges: IREdge[] }

      const flowNodes: FlowNode[] = parsed.nodes.map((n, i) => ({
        id: n.id,
        // Marketplace and Library nodes carry their own IR type; React Flow
        // knows them only as `custom`, and an unknown type draws an empty box.
        type: toFlowType(n.type),
        position: n.position ?? fallbackPosition(i),
        data: { irNode: n },
      }))

      const flowEdges = parsed.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        type: 'smoothstep' as const,
        label: e.label,
        ...pinnedHandles(e),
        style: { stroke: RUN_EDGE_COLOR, strokeWidth: 1.5 },
      }))

      return { nodes: flowNodes, edges: withEdgeSides(flowNodes, flowEdges) }
    } catch {
      return { nodes: [], edges: [] }
    }
  }, [ir])

  // Only the nodes in view are drawn; the rest carry an assumed size.
  const { nodes: sizedNodes, recordSizes } = useDrawableNodes(nodes)
  const drawnNodes = useMemo(
    () => sizedNodes.map((n) => (n.id === selectedId ? { ...n, selected: true } : n)),
    [sizedNodes, selectedId],
  )

  // Arrows on every link, and dashes moving into the steps that are running.
  const flowEdges = useMemo(
    () =>
      withFlow(
        edges,
        flowingEdgeIds(edges, [], runningNodeIds(true, nodeStatuses ?? {})),
        RUN_EDGE_COLOR,
      ),
    [edges, nodeStatuses],
  )

  function handleNodeClick(_: unknown, node: FlowNode) {
    onPickNode(node.id)
  }

  return (
    <NodeRegistryProvider workflowId={workflowId} given={given}>
      <ReactFlow
        nodes={drawnNodes}
        onNodesChange={recordSizes}
        edges={flowEdges}
        nodeTypes={nodeTypes as NodeTypes}
        edgeTypes={edgeTypes}
        // Only the nodes in view are drawn; the rest carry an assumed size.
        onlyRenderVisibleElements
        fitView
        fitViewOptions={FIT_VIEW_OPTIONS}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        // The step list is the way in by keyboard; a focused node would answer no key.
        nodesFocusable={false}
        edgesFocusable={false}
        onNodeClick={handleNodeClick}
        panOnDrag
        // The page scrolls past the canvas; the pinch and the buttons zoom.
        zoomOnScroll={false}
        preventScrolling={false}
        minZoom={0.2}
        proOptions={{ hideAttribution: true }}
        className="!bg-editor"
      >
        <Panel position="bottom-left">
          <ZoomControls />
        </Panel>
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="oklch(0.25 0 0)" />
      </ReactFlow>
    </NodeRegistryProvider>
  )
}

const ZOOM_MS = 150

function ZoomControls() {
  const { zoomIn, zoomOut, fitView } = useReactFlow()

  function handleZoomOut() {
    void zoomOut({ duration: ZOOM_MS })
  }

  function handleZoomIn() {
    void zoomIn({ duration: ZOOM_MS })
  }

  function handleFit() {
    void fitView({ ...FIT_VIEW_OPTIONS, duration: ZOOM_MS })
  }

  return (
    <TooltipProvider delayDuration={300}>
      <ControlGroup>
        <ControlButton label="Zoom out" onClick={handleZoomOut}>
          <Minus />
        </ControlButton>
        <ControlButton label="Zoom in" onClick={handleZoomIn}>
          <Plus />
        </ControlButton>
        <ControlButton label="Fit to screen" onClick={handleFit}>
          <Maximize />
        </ControlButton>
      </ControlGroup>
    </TooltipProvider>
  )
}
