import { useEffect, useMemo } from 'react'
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  useNodesInitialized,
  useReactFlow,
  useStore,
  type NodeMouseHandler,
  type NodeTypes,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Maximize2, Workflow, X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { nodeTypes } from '../canvas/nodes'
import { withEdgeSides } from '../../lib/canvas/node-sides'
import { EDGE_COLOR, withFlow } from '../../lib/canvas/edge-flow'
import { LabeledEdge } from '../canvas/labeled-edge'
import { withContainerEdgeColors } from '../../lib/container-edge-colors'
import { useWorkflowStore } from '../../stores/workflow-store'
import { TRIGGER_NODE_ID, isTriggerNodeId, triggerView } from '../../lib/trigger/trigger-view'
import { TriggerInspector } from '../trigger/trigger-inspector'
import { useIdeLayoutStore } from '../../stores/ide-layout-store'
import { useIdeStore } from '../../stores/ide-store'
import { highlightFor } from '../../lib/ide/step-map'
import { markedFileOf } from '../../lib/ide/tabs'
import { selectStep } from '../../lib/ide/step-actions'
import { previewSyncLabel } from '../../lib/ide/step-summary'
import { outlineCss } from '../../lib/ide/preview-outline'
import { PanToNode } from './preview-pan'
import { SaveVersionFirst } from './save-version-first'
import { StepInspector } from './step-inspector'
import { useStepSync } from './step-sync-context'
import { useDrawableNodes } from '../../hooks/use-drawable-nodes'
import { useSwitchView } from '../../hooks/use-switch-view'
import { IDE_SHORTCUTS, formatShortcut } from '../../lib/ide/shortcuts'
import { isMacPlatform } from '../../lib/platform'

const edgeTypes = { smoothstep: LabeledEdge }

const OUTLINE_SCOPE = 'ide-preview-flow'

/**
 * Padding leaves the graph breathing room against the panel edge; the zoom
 * ceiling stops a two-node workflow from filling the panel with one giant
 * card.
 */
const FIT_VIEW_OPTIONS = { padding: 0.18, maxZoom: 1, minZoom: 0.15 } as const

interface CanvasPreviewProps {
  workflowId: string
  /** Carried across so the canvas opens the same version being read here. */
  versionParam?: string
}

/**
 * The workflow's graph, read-only, in a resizable panel on the right of the editor.
 *
 * Code mode is a dev workspace, not a consolation prize for people who can
 * use the canvas: someone editing a step still needs to see where that step
 * sits. What it shows is the saved version's graph — the same thing the open
 * files were generated from — so it stays in step with the code on screen.
 *
 * It is docked beside the editor, not over it: a drawer hid the code it was
 * meant to sit next to. It starts at 28% of the window, wide enough to read a
 * real graph, and can be dragged or hidden; the editor narrows to make room.
 *
 * The graph follows the editor: the open file's step is outlined, a helper
 * file outlines every step that imports it, and a click on a step opens its
 * file and details. Nothing here edits the graph. Editing it is what the canvas is for, which
 * is why the way over is labelled for that rather than for the navigation:
 * "Edit on canvas" says what the canvas adds, where "Open canvas" only said
 * where it goes.
 */
export function CanvasPreview({ workflowId, versionParam }: CanvasPreviewProps) {
  const {
    nodes: graphNodes,
    edges,
    trigger,
  } = useWorkflowStore(useShallow((s) => ({ nodes: s.nodes, edges: s.edges, trigger: s.trigger })))
  // The Trigger node sits above the entry, as on the canvas; the graph never holds it.
  const triggerShown = useMemo(
    () => triggerView(trigger, graphNodes, edges),
    [trigger, graphNodes, edges],
  )
  const { map, graphVersionId, codeVersionId, versions, hasVersion } = useStepSync()
  const activePath = useIdeStore((s) => s.activePath)
  const selectedNodeId = useIdeStore((s) => s.selectedNodeId)
  const togglePreview = useIdeLayoutStore((s) => s.togglePreview)
  const switchView = useSwitchView(workflowId)
  const hideHint = formatShortcut(IDE_SHORTCUTS.togglePreview, isMacPlatform())

  const highlight = useMemo(() => highlightFor(map, markedFileOf(activePath)), [map, activePath])
  // Selection is drawn from the IDE's own state; the graph in the store is
  // never touched. Outlines are CSS (below), so typing in a file does not
  // rebuild any node.
  const selectable = useMemo(() => {
    const steps = graphNodes.map((node) => {
      const selected = node.id === selectedNodeId
      return selected === Boolean(node.selected) ? node : { ...node, selected }
    })
    if (!triggerShown) return steps
    const triggerSelected = isTriggerNodeId(selectedNodeId)
    const triggerNode =
      triggerSelected === Boolean(triggerShown.node.selected)
        ? triggerShown.node
        : { ...triggerShown.node, selected: triggerSelected }
    return [triggerNode, ...steps]
  }, [graphNodes, selectedNodeId, triggerShown])
  // React Flow measures the nodes, but they are not stored anywhere: their
  // sizes are kept here. Only the nodes in view are drawn; the rest carry an
  // assumed size.
  const { nodes, recordSizes: onNodesChange } = useDrawableNodes(selectable)
  // Sides from the measured nodes: the sizes React Flow draws them at.
  const styledEdges = useMemo(() => {
    const graph = withEdgeSides(nodes, withContainerEdgeColors(graphNodes, edges))
    const toEntry = triggerShown?.edge
    return withFlow(toEntry ? [toEntry, ...graph] : graph)
  }, [nodes, graphNodes, edges, triggerShown])
  const outlines = outlineCss(OUTLINE_SCOPE, highlight.primary, highlight.usedBy)
  const selectedExists = selectedNodeId !== null && graphNodes.some((n) => n.id === selectedNodeId)
  const triggerInspected = triggerShown !== null && isTriggerNodeId(selectedNodeId)
  const inspectedNodeId = selectedExists || triggerInspected ? selectedNodeId : null
  const syncLabel = previewSyncLabel({ graphVersionId, codeVersionId, versions })
  const usedByCount = highlight.primary.length === 0 ? highlight.usedBy.length : 0

  function handleEditOnCanvas() {
    void switchView('canvas', {
      version: versionParam,
      ...(inspectedNodeId && { node: inspectedNodeId }),
    })
  }

  // The Trigger node has no file of its own: selecting it shows its inspector.
  const handleNodeClick: NodeMouseHandler = (_event, node) => {
    if (isTriggerNodeId(node.id)) {
      useIdeStore.getState().selectNode(TRIGGER_NODE_ID)
      return
    }
    selectStep(map, node.id, 'editor')
  }

  const handleNodeDoubleClick: NodeMouseHandler = (_event, node) => {
    void switchView('canvas', { version: versionParam, node: node.id })
  }

  function handlePaneClick() {
    useIdeStore.getState().selectNode(null)
  }

  return (
    <>
      {/* The panel's size and place belong to the workspace layout, so this
          fills whatever it is given. */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Workflow className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs font-medium text-foreground">Canvas preview</span>
          {graphNodes.length > 0 && (
            <span className="rounded-full bg-muted/60 px-1.5 py-px text-2xs tabular-nums text-muted-foreground">
              {graphNodes.length}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={handleEditOnCanvas}
            title="Open the full canvas, where the graph can be edited"
            className="inline-flex h-6 items-center gap-1.5 rounded px-1.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            <Maximize2 className="h-3 w-3" />
            Edit on canvas
          </button>
          <button
            type="button"
            onClick={togglePreview}
            title={`Hide canvas preview (${hideHint})`}
            aria-label="Hide canvas preview"
            className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      {(syncLabel || usedByCount > 0) && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1 text-2xs text-muted-foreground">
          <span className="truncate">{syncLabel}</span>
          {usedByCount > 0 && (
            <span className="shrink-0 text-foreground">
              Used by {usedByCount} {usedByCount === 1 ? 'step' : 'steps'}
            </span>
          )}
        </div>
      )}
      {selectedExists && <StepInspector nodeId={selectedNodeId} />}
      {triggerInspected && <TriggerInspector />}
      <div className={`${OUTLINE_SCOPE} min-h-0 flex-1`}>
        {outlines && <style>{outlines}</style>}
        {graphNodes.length === 0 ? (
          hasVersion ? (
            <PreviewEmptyState />
          ) : (
            <SaveVersionFirst workflowId={workflowId} reason="The preview shows a saved version." />
          )
        ) : (
          <ReactFlow
            nodes={nodes}
            edges={styledEdges}
            nodeTypes={nodeTypes as NodeTypes}
            edgeTypes={edgeTypes}
            onlyRenderVisibleElements
            fitView
            fitViewOptions={FIT_VIEW_OPTIONS}
            minZoom={FIT_VIEW_OPTIONS.minZoom}
            onNodesChange={onNodesChange}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable
            onNodeClick={handleNodeClick}
            onNodeDoubleClick={handleNodeDoubleClick}
            onPaneClick={handlePaneClick}
            // Tab order belongs to the editor next door, not to thirty nodes.
            nodesFocusable={false}
            edgesFocusable={false}
            panOnDrag
            zoomOnScroll
            defaultEdgeOptions={{
              type: 'smoothstep',
              style: { stroke: EDGE_COLOR, strokeWidth: 1.25 },
            }}
            proOptions={{ hideAttribution: true }}
            className="!bg-background"
          >
            <FitToPanel />
            <PanToNode nodeId={highlight.primary[0] ?? null} />
            <PanToNode nodeId={selectedExists ? selectedNodeId : null} />
            <Background
              variant={BackgroundVariant.Dots}
              gap={20}
              size={1}
              color="var(--muted-foreground)"
              style={{ opacity: 0.3 }}
            />
            <Controls
              showInteractive={false}
              className="!rounded-lg !border !border-border !bg-card !shadow-lg [&_button]:!border-border [&_button]:!bg-transparent [&_button]:!text-muted-foreground [&_button:hover]:!bg-muted/60 [&_button:hover]:!text-foreground/80"
            />
          </ReactFlow>
        )}
      </div>
    </>
  )
}

/**
 * Frames the graph once there is something real to frame.
 *
 * The `fitView` prop fits on init, which is before the nodes have been
 * measured and before the panel has its final width — so it computes a zoom
 * for a bounding box that does not exist yet and leaves the graph tiny and
 * half outside the panel. React Flow already tracks both facts; this waits
 * for them and fits again.
 */
function FitToPanel() {
  const initialized = useNodesInitialized()
  const width = useStore((s) => s.width)
  const height = useStore((s) => s.height)
  const { fitView } = useReactFlow()

  useEffect(() => {
    if (!initialized || width === 0 || height === 0) return
    void fitView(FIT_VIEW_OPTIONS)
  }, [initialized, width, height, fitView])

  return null
}

function PreviewEmptyState() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center">
      <Workflow className="mb-1 h-5 w-5 text-muted-foreground/30" />
      <p className="text-xs font-medium text-muted-foreground">No graph in this version</p>
      <p className="text-2xs text-muted-foreground">Nodes added on the canvas appear here.</p>
    </div>
  )
}
