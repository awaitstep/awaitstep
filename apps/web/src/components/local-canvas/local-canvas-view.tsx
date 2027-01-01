import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  Panel,
  ReactFlow,
  useReactFlow,
  type NodeChange,
  type NodeTypes,
} from '@xyflow/react'
import { Grid2x2, Maximize, Minimize2, Minus, Plus, Redo2, Rows3, Undo2 } from 'lucide-react'
import type { ArtifactIR, LocalFinding, WorkflowNode } from '@awaitstep/ir'
import { nodeTypes } from '../canvas/nodes'
import { LabeledEdge } from '../canvas/labeled-edge'
import { ControlButton, ControlGroup } from '../canvas/canvas-control-button'
import { pinnedHandles, withEdgeSides } from '../../lib/canvas/node-sides'
import { nodePlaces, type Places } from '../../lib/local-canvas/places'
import { useDrawableNodes } from '../../hooks/use-drawable-nodes'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { CanvasDensityContext } from '../canvas/canvas-density'
import { toFlowType, useWorkflowStore, type FlowNode } from '../../stores/workflow-store'
import {
  NO_MOVES,
  moved,
  redone,
  undone,
  type History,
  type NodeMove,
  type Place,
} from '../../lib/local-canvas/moves'
import type { NodeWriter } from '../canvas/node-config-panel'
import { LocalNodeSettings } from './local-node-settings'
import { asFlowNodes } from '../../hooks/use-ir-nodes'
import { useWorkflowTypeContext } from '../../lib/monaco/use-workflow-type-context'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import {
  edited,
  stepped,
  valueOf,
  type NodeEdit,
  type NodeEdits,
  type NodeValue,
} from '../../lib/local-canvas/edits'
import { LocalNodeDetails } from './local-node-details'
import { LocalProblemsCard } from './local-problems-card'
import { LocalStoppedNote } from './local-stopped-note'

const edgeTypes = { smoothstep: LabeledEdge }
/** One thing Undo takes back: a node moved, or a node's name and inputs changed. */
type Step = { move: NodeMove } | { edit: { id: string; from: NodeValue; to: NodeValue } }
// The dashboard's selected look, on the node whose details are open. The node is never selected
// itself: a selected node offers the editor's own actions.
const OPENED_NODE = {
  detailed: 'rounded-[12px] outline outline-1 outline-primary-ink ring-[3px] ring-primary-ink/20',
  // A compact step's box stays the detailed card's size with the square at its centre: the look
  // goes on the square, as the dashboard's does.
  compact:
    '[&_[data-node-part=body]>div:first-child]:border-primary-ink [&_[data-node-part=body]>div:first-child]:ring-[3px] [&_[data-node-part=body]>div:first-child]:ring-primary-ink/20',
}
const EDGE_COLOR = 'oklch(0.5 0 0)'
// Fitting never zooms past 100%, as on the editor canvas.
const FIT = { maxZoom: 1 }
const ZOOM_MS = 150

interface LocalCanvasViewProps {
  path: string
  /** The last workflow the files made. */
  document: ArtifactIR
  findings: LocalFinding[]
  /** Set while the files no longer make a workflow: the drawing is the last one that did. */
  brokenFile: string | null
  connected: boolean
  /** Where moved nodes are until Save writes them: nothing reaches the files before that. */
  held: Record<string, Place>
  /** A change made in a node's settings: kept above, shown here, written by Save. */
  /** The nodes as the files hold them, without the page's edits. */
  fileNodes: readonly WorkflowNode[]
  /** The names and inputs changed in a node's settings: kept above, shown here, written by Save. */
  edits: NodeEdits
  onEdits: (change: (before: NodeEdits) => NodeEdits) => void
  /** Moves with every reload from the files. */
  reloads: number
  onHeld: (change: (before: Record<string, Place>) => Record<string, Place>) => void
  changed: { files: string[]; at: number }
  full: boolean
  onExitFullScreen: () => void
}

/** What the line beside the controls says, until the next thing happens. */
type Said = { text: string; at: number } | null

/** "Updated from workflow.json" for the files of this folder that changed, the layout file aside. */
function updatedFrom(path: string, files: readonly string[]): string | null {
  const own = files
    .filter((file) => file.startsWith(`${path}/`))
    .map((file) => file.slice(path.length + 1))
    .filter((file) => file !== 'layout.json')
  if (own.length === 0) return null
  return own.length === 1 ? `Updated from ${own[0]}` : 'Updated from your files'
}

/** The workflow drawn with the dashboard's nodes. Nodes can be moved; nothing else can change. */
export function LocalCanvasView({
  path,
  document,
  findings,
  brokenFile,
  connected,
  held,
  onHeld: setHeld,
  fileNodes,
  edits,
  onEdits,
  reloads,
  changed,
  full,
  onExitFullScreen,
}: LocalCanvasViewProps) {
  const flow = useReactFlow()
  // What an expression in a node's settings can name: the other nodes' outputs and `env`.
  useWorkflowTypeContext()
  const { registry } = useNodeRegistry()
  const density = useCanvasLayoutStore((s) => s.density)
  const setDensity = useCanvasLayoutStore((s) => s.setDensity)
  const [dragFrom, setDragFrom] = useState<Record<string, Place>>({})
  // Moves and edits in the order they were made: Undo and Redo step through both.
  const [history, setHistory] = useState<History<Step>>(NO_MOVES)
  // A reload drops what the page held, so there is nothing left to step back to.
  const [reloadsSeen, setReloadsSeen] = useState(reloads)
  if (reloads !== reloadsSeen) {
    setReloadsSeen(reloads)
    setHistory(NO_MOVES)
  }
  // The edits as of the last change, for two changes made before the page draws again.
  const latest = useRef(edits)
  latest.current = edits
  const [said, setSaid] = useState<Said>(null)
  const [opened, setOpened] = useState<string | null>(null)
  // When this workflow's own files last changed, a node's saved place aside: the page's own
  // moves change the layout file and are no news.
  const [filesAt, setFilesAt] = useState(changed.at)
  // The problems card, once closed, stays closed until the files change again.
  const [dismissedAt, setDismissedAt] = useState<number | null>(null)
  const [seenChange, setSeenChange] = useState(changed.at)
  if (changed.at !== seenChange) {
    setSeenChange(changed.at)
    const text = updatedFrom(path, changed.files)
    if (text) {
      setSaid({ text, at: changed.at })
      setFilesAt(changed.at)
    }
  }
  // The places given to nodes the layout file doesn't place, kept until the files change.
  const [fallback, setFallback] = useState<{ at: number; given: Places }>({
    at: filesAt,
    given: {},
  })

  const locked = !connected || brokenFile !== null

  const { places, given } = useMemo(
    () => nodePlaces(document.nodes, fallback.at === filesAt ? fallback.given : {}),
    [document, fallback, filesAt],
  )
  if (fallback.at !== filesAt || JSON.stringify(fallback.given) !== JSON.stringify(given)) {
    setFallback({ at: filesAt, given })
  }
  const nodes = useMemo<FlowNode[]>(
    () =>
      document.nodes.map((node) => ({
        id: node.id,
        // Marketplace nodes carry their own type; React Flow knows them only as `custom`.
        type: toFlowType(node.type),
        position: held[node.id] ?? places[node.id]!,
        data: { irNode: node },
        ...(node.id === opened && { className: OPENED_NODE[density] }),
      })),
    [document, places, held, opened, density],
  )
  const edges = useMemo(
    () =>
      withEdgeSides(
        nodes,
        document.edges.map((edge) => ({
          id: edge.id,
          source: edge.source,
          target: edge.target,
          type: 'smoothstep' as const,
          label: edge.label,
          ...pinnedHandles(edge),
          style: { stroke: EDGE_COLOR, strokeWidth: 1.5 },
        })),
      ),
    [nodes, document],
  )
  const { nodes: drawnNodes, recordSizes } = useDrawableNodes(nodes)

  function handleNodesChange(changes: NodeChange[]) {
    recordSizes(changes)
    const dragged = changes.flatMap((change) =>
      change.type === 'position' && change.position ? [[change.id, change.position] as const] : [],
    )
    if (dragged.length > 0) setHeld((before) => ({ ...before, ...Object.fromEntries(dragged) }))
  }

  /** Puts a node at a place on the page: held while it differs from the files, let go when not. */
  function place(id: string, to: Place) {
    const saved = Object.hasOwn(places, id) ? places[id] : undefined
    if (saved && saved.x === to.x && saved.y === to.y) {
      setHeld(({ [id]: _same, ...rest }) => rest)
    } else {
      setHeld((before) => ({ ...before, [id]: to }))
    }
  }

  function handleDragStart(_event: unknown, node: { id: string; position: Place }) {
    setDragFrom((before) => ({ ...before, [node.id]: node.position }))
  }

  function handleDragStop(_event: unknown, node: { id: string; position: Place }) {
    const from = Object.hasOwn(dragFrom, node.id) ? dragFrom[node.id] : undefined
    if (!from) return
    const to = { x: Math.round(node.position.x), y: Math.round(node.position.y) }
    place(node.id, to)
    if (from.x === to.x && from.y === to.y) return
    setHistory((before) => moved<Step>(before, { move: { id: node.id, from, to } }))
  }

  function step(next: { move: Step; history: History<Step> } | null, back: boolean) {
    if (!next || locked) return
    if ('move' in next.move) {
      const { id, from, to } = next.move.move
      place(id, back ? from : to)
    } else {
      const { id, from, to } = next.move.edit
      const node = fileNodes.find((one) => one.id === id)
      if (node) setEdits(stepped(latest.current, node, back ? from : to))
    }
    setHistory(next.history)
  }

  function setEdits(next: NodeEdits) {
    latest.current = next
    onEdits(() => next)
  }

  /** One change from a node's settings. Changes to one node in a row are one step to undo. */
  function edit(nodeId: string, change: (now: NodeEdit) => NodeEdit) {
    const node = fileNodes.find((one) => one.id === nodeId)
    if (!node || locked) return
    const before = latest.current
    const from = valueOf(before, node)
    const next = edited(before, node, change)
    const to = valueOf(next, node)
    setEdits(next)
    setHistory((steps) => {
      const last = steps.past.at(-1)
      // One step while the page still holds the edit; after a save a change is a step of its own.
      if (last && 'edit' in last && last.edit.id === nodeId && Object.hasOwn(before, nodeId)) {
        return { past: [...steps.past.slice(0, -1), { edit: { ...last.edit, to } }], future: [] }
      }
      return moved<Step>(steps, { edit: { id: nodeId, from, to } })
    })
  }
  const editNow = useRef(edit)
  editNow.current = edit

  function handleUndo() {
    step(undone(history), true)
  }

  function handleRedo() {
    step(redone(history), false)
  }

  function handleNodeClick(_event: unknown, node: { id: string }) {
    setOpened(node.id)
  }

  function handleCloseDetails() {
    setOpened(null)
  }

  function handleOpenProblem(nodeId: string) {
    if (!document.nodes.some((one) => one.id === nodeId)) return
    setOpened(nodeId)
    void flow.fitView({ ...FIT, nodes: [{ id: nodeId }], duration: ZOOM_MS })
  }

  function handleZoomOut() {
    void flow.zoomOut({ duration: ZOOM_MS })
  }

  function handleZoomIn() {
    void flow.zoomIn({ duration: ZOOM_MS })
  }

  function handleFit() {
    void flow.fitView({ ...FIT, duration: ZOOM_MS })
  }

  function handleDetailed() {
    setDensity('detailed')
  }

  function handleCompact() {
    setDensity('compact')
  }

  function handleDismiss() {
    setDismissedAt(filesAt)
  }

  // The nodes draw their own problem mark from the canvas's check result, which lives in a store
  // outside React: it is given the files' findings, and cleared when the page leaves.
  useEffect(() => {
    const issues = findings.flatMap((finding) => {
      const node = document.nodes.find((one) => one.id === finding.nodeId)
      const severity = finding.warning ? ('warning' as const) : ('error' as const)
      return node
        ? [{ nodeId: node.id, nodeName: node.name, severity, message: finding.message }]
        : []
    })
    useWorkflowStore.setState({ validationResult: { issues, canPublish: false } })
    return () => useWorkflowStore.setState({ validationResult: null })
  }, [findings, document])

  // A node's settings read the workflow from the same store the dashboard's canvas fills: it is
  // given the files' workflow, with the page's edits on it, and emptied when the page leaves.
  useEffect(() => {
    useWorkflowStore.setState({
      nodes: asFlowNodes(document.nodes).map((node) => ({
        ...node,
        type: toFlowType(node.data.irNode.type),
      })),
      edges: document.edges,
      metadata: document.metadata,
      kind: document.kind ?? 'workflow',
      nameStyle: document.nameStyle ?? 'typed',
      runtimeProvider: document.runtime?.provider ?? null,
      runtimeResources: document.runtime?.resources ?? [],
      workflowEnvVars: (document.runtime?.env ?? []).map((variable) => ({
        name: variable.name,
        value: '',
      })),
      isDirty: false,
    })
  }, [document])
  useEffect(() => () => useWorkflowStore.getState().reset(), [])

  // Changes land on the page, never in the store: Save writes them to the node's file. The
  // connections are the graph file's, so the settings can't change them.
  const writer = useMemo<NodeWriter>(
    () => ({
      setField: (nodeId, fieldId, value) =>
        editNow.current(nodeId, (now) => ({ ...now, data: { ...now.data, [fieldId]: value } })),
      rename: (nodeId, name) => editNow.current(nodeId, (now) => ({ ...now, name })),
      setOutgoing: () => {},
      fixedConnections: true,
    }),
    [],
  )

  const openedNode = document.nodes.find((node) => node.id === opened)

  return (
    <CanvasDensityContext.Provider value={density}>
      <ReactFlow
        nodes={drawnNodes}
        edges={edges}
        nodeTypes={nodeTypes as NodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={handleNodesChange}
        onNodeDragStart={handleDragStart}
        onNodeDragStop={handleDragStop}
        onNodeClick={handleNodeClick}
        onlyRenderVisibleElements
        fitView
        fitViewOptions={FIT}
        nodesDraggable={!locked}
        nodesConnectable={false}
        // Never selected: a selected node offers the editor's own actions.
        elementsSelectable={false}
        edgesFocusable={false}
        deleteKeyCode={null}
        minZoom={0.2}
        proOptions={{ hideAttribution: true }}
        className="!bg-editor flex-1"
      >
        <Panel position="bottom-left" className="flex flex-wrap items-center gap-2">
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
          <ControlGroup>
            <ControlButton
              label="Undo"
              off={locked || history.past.length === 0}
              onClick={handleUndo}
            >
              <Undo2 />
            </ControlButton>
            <ControlButton
              label="Redo"
              off={locked || history.future.length === 0}
              onClick={handleRedo}
            >
              <Redo2 />
            </ControlButton>
          </ControlGroup>
          <ControlGroup>
            <ControlButton
              label="Detailed nodes"
              pressed={density === 'detailed'}
              onClick={handleDetailed}
            >
              <Rows3 />
            </ControlButton>
            <ControlButton
              label="Compact nodes"
              pressed={density === 'compact'}
              onClick={handleCompact}
            >
              <Grid2x2 />
            </ControlButton>
          </ControlGroup>
          {full && (
            <ControlGroup>
              <ControlButton label="Exit full screen" onClick={onExitFullScreen}>
                <Minimize2 />
              </ControlButton>
            </ControlGroup>
          )}
          {said && brokenFile === null && (
            // Shown for three seconds, then gone; a new line starts over. Not while a file can't be
            // read: nothing was updated from it.
            <span
              key={said.at}
              role="status"
              className="animate-out fade-out fill-mode-forwards rounded-md bg-card px-2 py-1 text-2xs text-muted-foreground delay-[2500ms] duration-500"
            >
              {said.text}
            </span>
          )}
        </Panel>
        {openedNode && !full && !registry.get(openedNode.type) && (
          // A node that isn't installed here has no settings to draw: its inputs as the files hold them.
          <Panel position="top-right">
            <LocalNodeDetails node={openedNode} onClose={handleCloseDetails} />
          </Panel>
        )}
        {openedNode && !full && registry.get(openedNode.type) && (
          <LocalNodeSettings
            nodeId={openedNode.id}
            readOnly={locked}
            writer={writer}
            onClose={handleCloseDetails}
          />
        )}
        {!full && (
          // One column, so the notes and the card never cover each other on a narrow window.
          <Panel
            position="bottom-right"
            className="flex max-w-[calc(100%-2rem)] flex-col items-end gap-2"
          >
            {!connected && <LocalStoppedNote />}
            {findings.length > 0 && (brokenFile !== null || dismissedAt !== filesAt) && (
              <LocalProblemsCard
                findings={findings}
                brokenFile={brokenFile}
                onClose={handleDismiss}
                onOpenNode={handleOpenProblem}
              />
            )}
          </Panel>
        )}
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="oklch(0.25 0 0)" />
      </ReactFlow>
    </CanvasDensityContext.Provider>
  )
}
