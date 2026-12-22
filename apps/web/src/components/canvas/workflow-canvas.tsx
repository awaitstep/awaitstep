import { useCallback, useRef, useState } from 'react'
import {
  ReactFlow,
  Background,
  MiniMap,
  BackgroundVariant,
  Panel,
  type ReactFlowInstance,
  type NodeTypes,
  type Connection,
  type Edge,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useShallow } from 'zustand/react/shallow'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { useWorkflowStore, type FlowNode } from '../../stores/workflow-store'
import { EDGE_WIDTH, EDGE_COLOR } from '../../lib/canvas/edge-flow'
import { connectionFits } from '../../lib/canvas/connection-rules'
import { focusNodeSettings } from '../../lib/canvas/node-settings-anchor'
import { CANVAS_GRID, SNAP_STEP } from '../../lib/canvas/place-beside'
import { useWorkflowTypeContext } from '../../lib/monaco/use-workflow-type-context'
import { isTriggerNodeId } from '../../lib/trigger/trigger-view'
import { CanvasContextMenu } from './canvas-context-menu'
import { CanvasDensityContext } from './canvas-density'
import { CanvasLanguageService } from './canvas-language-service'
import { CanvasMenuNodeContext } from './canvas-menu-node'
import { CanvasViewControls } from './canvas-view-controls'
import { FIT_VIEW_OPTIONS } from './canvas-viewport'
import { CenterOnNode } from './center-on-node'
import { LabeledEdge } from './labeled-edge'
import { canLeaveSelectedNode, selectEdgeIfAllowed } from './leave-guard'
import { nodeTypes } from './nodes'
import { useCanvasDrop } from './use-canvas-drop'
import { useCanvasEditKeys } from './use-canvas-edit-keys'
import { useCanvasMenu } from './use-canvas-menu'
import { useCanvasShortcuts } from './use-canvas-shortcuts'
import { useMovingMinimap } from './use-moving-minimap'
import { useStyledEdges } from './use-styled-edges'
import { useTriggerOnCanvas } from './use-trigger-on-canvas'

const edgeTypes = { smoothstep: LabeledEdge }

const SNAP_GRID: [number, number] = [SNAP_STEP, SNAP_STEP]

interface WorkflowCanvasProps {
  /** Opens centred on this node instead of fitting the whole graph. Unknown ids are ignored. */
  focusNodeId?: string
  /** The saved workflow on show, null while it is new: its project files back the step editors' imports. */
  workflowId: string | null
  /** The `?version=` on show, so those are that version's files. */
  versionParam?: string
}

export function WorkflowCanvas({ focusNodeId, workflowId, versionParam }: WorkflowCanvasProps) {
  // Keep Monaco's per-workflow ambient types (Env, node outputs) in sync
  // with the canvas for every editor pane on this page.
  useWorkflowTypeContext()
  const reactFlowInstance = useRef<ReactFlowInstance<FlowNode> | null>(null)
  // Only what the canvas draws and does: a change elsewhere in the store (a
  // check's result, the dirty flag, metadata) does not re-render it.
  const { nodes, onEdgesChange, onConnect, selectNode, readOnly } = useWorkflowStore(
    useShallow((s) => ({
      nodes: s.nodes,
      onEdgesChange: s.onEdgesChange,
      onConnect: s.onConnect,
      selectNode: s.selectNode,
      readOnly: s.readOnly,
    })),
  )
  const density = useCanvasLayoutStore((s) => s.density)
  const closeToolLists = useCanvasLayoutStore((s) => s.closeToolLists)
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const focusedNodeExists = focusNodeId !== undefined && nodes.some((n) => n.id === focusNodeId)

  const { moving, handleMoveStart, handleMoveEnd } = useMovingMinimap()
  const { entryId, shownNodes, handleNodesChange } = useTriggerOnCanvas()
  const { hoveredEdgeId, onDragOver, onDrop, onDragLeave } = useCanvasDrop(reactFlowInstance)
  const styledEdges = useStyledEdges({ entryId, hoveredEdgeId, hoveredNodeId })
  const {
    contextMenu,
    menuNodeValue,
    closeContextMenu,
    onNodeContextMenu,
    onPaneContextMenu,
    handleContextMenuAction,
  } = useCanvasMenu({ reactFlowInstance, workflowId, versionParam })
  useCanvasEditKeys()
  const { handleFit } = useCanvasShortcuts(reactFlowInstance)

  const validatedSelectNode = useCallback(
    (nodeId: string | null) => {
      if (canLeaveSelectedNode(nodeId)) selectNode(nodeId)
    },
    [selectNode],
  )

  // A click only selects: the settings open from the node's own buttons, its menu or a double-click.
  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, node: FlowNode) => {
      if (node.id !== useWorkflowStore.getState().selectedNodeId) validatedSelectNode(node.id)
    },
    [validatedSelectNode],
  )

  const handleNodeDoubleClick = useCallback((event: React.MouseEvent, node: FlowNode) => {
    // Two quick presses on one of the node's buttons are that button's.
    if (event.target instanceof Element && event.target.closest('button')) return
    // Refused while the step before it can't be left.
    if (useWorkflowStore.getState().selectedNodeId !== node.id) return
    const layout = useCanvasLayoutStore.getState()
    layout.closeToolPanels()
    layout.setInspectorOpen(true)
    focusNodeSettings()
  }, [])

  // A drag the store would turn away shows as refused while it is dragged.
  const isValidConnection = useCallback((connection: Connection | Edge) => {
    const { nodes: current, edges: currentEdges } = useWorkflowStore.getState()
    return connectionFits(current, currentEdges, connection)
  }, [])

  const handleNodeMouseEnter = useCallback((_event: React.MouseEvent, node: { id: string }) => {
    setHoveredNodeId(node.id)
  }, [])
  const handleNodeMouseLeave = useCallback(() => setHoveredNodeId(null), [])

  const menuNode =
    contextMenu?.type === 'node' ? nodes.find((n) => n.id === contextMenu.nodeId) : undefined

  return (
    <div className="h-full w-full">
      {workflowId !== null && (
        <CanvasLanguageService
          workflowId={workflowId}
          versionParam={versionParam}
          editable={!readOnly}
        />
      )}
      <CanvasDensityContext.Provider value={density}>
        <CanvasMenuNodeContext.Provider value={menuNodeValue}>
          <ReactFlow
            nodes={shownNodes}
            edges={styledEdges}
            onNodesChange={handleNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            // A click on a handle opens its + selector rather than starting a connection.
            connectOnClick={false}
            onInit={(instance) => {
              reactFlowInstance.current = instance
            }}
            onDragOver={onDragOver}
            onDrop={onDrop}
            onDragLeave={onDragLeave}
            onPointerDownCapture={closeToolLists}
            onNodeClick={handleNodeClick}
            onNodeDoubleClick={handleNodeDoubleClick}
            onEdgeClick={(_event, edge) => selectEdgeIfAllowed(edge.id)}
            onPaneClick={() => validatedSelectNode(null)}
            onNodeContextMenu={onNodeContextMenu}
            onNodeMouseEnter={handleNodeMouseEnter}
            onNodeMouseLeave={handleNodeMouseLeave}
            onPaneContextMenu={onPaneContextMenu}
            onMoveStart={handleMoveStart}
            onMoveEnd={handleMoveEnd}
            nodeTypes={nodeTypes as NodeTypes}
            edgeTypes={edgeTypes}
            // A large workflow would otherwise put every node and edge in the page.
            onlyRenderVisibleElements
            fitView={!focusedNodeExists}
            fitViewOptions={FIT_VIEW_OPTIONS}
            snapToGrid
            snapGrid={SNAP_GRID}
            defaultEdgeOptions={{
              type: 'smoothstep',
              style: { stroke: EDGE_COLOR, strokeWidth: EDGE_WIDTH },
            }}
            proOptions={{ hideAttribution: true }}
            className="!bg-background"
          >
            {focusNodeId !== undefined && focusedNodeExists && (
              <CenterOnNode nodeId={focusNodeId} />
            )}
            <Background
              variant={BackgroundVariant.Dots}
              gap={CANVAS_GRID}
              size={1}
              color="var(--canvas-dot)"
            />
            <Panel position="bottom-left" className="!bottom-0 !left-0 !m-4">
              <CanvasViewControls readOnly={readOnly} onFit={handleFit} />
            </Panel>
            {moving && (
              <MiniMap
                className="!rounded-lg !border !border-border !bg-card"
                nodeColor="var(--muted-foreground)"
                maskColor="var(--background)"
                pannable
                zoomable
              />
            )}
          </ReactFlow>
        </CanvasMenuNodeContext.Provider>
      </CanvasDensityContext.Provider>
      {contextMenu && (
        <CanvasContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          type={contextMenu.type}
          readOnly={readOnly}
          trigger={contextMenu.type === 'node' && isTriggerNodeId(contextMenu.nodeId)}
          canOpenCode={workflowId !== null && menuNode?.data.irNode.type === 'step'}
          onAction={handleContextMenuAction}
          onClose={closeContextMenu}
        />
      )}
    </div>
  )
}
