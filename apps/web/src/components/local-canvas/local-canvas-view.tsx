import { useEffect, useMemo, useState } from 'react'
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
import { useQueryClient } from '@tanstack/react-query'
import type { ArtifactIR, LocalFinding } from '@awaitstep/ir'
import { nodeTypes } from '../canvas/nodes'
import { LabeledEdge } from '../canvas/labeled-edge'
import { ControlButton, ControlGroup } from '../canvas/canvas-control-button'
import { Button } from '../ui/button'
import { pinnedHandles, withEdgeSides } from '../../lib/canvas/node-sides'
import { nodePlaces, type Places } from '../../lib/local-canvas/places'
import { useDrawableNodes } from '../../hooks/use-drawable-nodes'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { toFlowType, useWorkflowStore, type FlowNode } from '../../stores/workflow-store'
import { localCanvasKeys, moveLocalNode } from '../../lib/local-canvas/api'
import {
  NO_MOVES,
  moved,
  redone,
  undone,
  type MoveHistory,
  type NodeMove,
} from '../../lib/local-canvas/moves'
import { LocalNodeDetails } from './local-node-details'
import { LocalProblemsCard } from './local-problems-card'
import { LocalStoppedNote } from './local-stopped-note'

const edgeTypes = { smoothstep: LabeledEdge }
// The dashboard's selected look, on the node whose details are open. The node is never selected
// itself: a selected node offers the editor's own actions.
const OPENED_NODE =
  'rounded-[12px] outline outline-1 outline-primary-ink ring-[3px] ring-primary-ink/20'
const EDGE_COLOR = 'oklch(0.5 0 0)'
// Fitting never zooms past 100%, as on the editor canvas.
const FIT = { maxZoom: 1 }
const ZOOM_MS = 150

type Place = { x: number; y: number }

interface LocalCanvasViewProps {
  path: string
  /** The last workflow the files made. */
  document: ArtifactIR
  findings: LocalFinding[]
  /** Set while the files no longer make a workflow: the drawing is the last one that did. */
  brokenFile: string | null
  connected: boolean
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
  changed,
  full,
  onExitFullScreen,
}: LocalCanvasViewProps) {
  const queries = useQueryClient()
  const flow = useReactFlow()
  const density = useCanvasLayoutStore((s) => s.density)
  const setDensity = useCanvasLayoutStore((s) => s.setDensity)
  // Where moved nodes are until Save writes them: nothing reaches the files before that.
  const [held, setHeld] = useState<Record<string, Place>>({})
  const [dragFrom, setDragFrom] = useState<Record<string, Place>>({})
  const [saving, setSaving] = useState(false)
  const [history, setHistory] = useState<MoveHistory>(NO_MOVES)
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
        ...(node.id === opened && { className: OPENED_NODE }),
      })),
    [document, places, held, opened],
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
    setHistory((before) => moved(before, { id: node.id, from, to }))
  }

  function step(next: { move: NodeMove; history: MoveHistory } | null, back: boolean) {
    if (!next || locked) return
    place(next.move.id, back ? next.move.from : next.move.to)
    setHistory(next.history)
  }

  function handleUndo() {
    step(undone(history), true)
  }

  function handleRedo() {
    step(redone(history), false)
  }

  const unsaved = Object.keys(held).length
  const canSave = unsaved > 0 && !locked && !saving

  /** Writes every moved node to the layout file; a node stays held until the files hold its place. */
  async function handleSave() {
    if (!canSave) return
    setSaving(true)
    const moves = Object.entries(held)
    const written: string[] = []
    for (const [id, to] of moves) {
      if (await moveLocalNode({ path, id, x: to.x, y: to.y })) written.push(id)
    }
    await queries.invalidateQueries({ queryKey: localCanvasKeys.workflow(path) })
    setHeld((now) =>
      Object.fromEntries(
        Object.entries(now).filter(([id, at]) => {
          const sent = moves.find(([moved]) => moved === id)?.[1]
          return !(written.includes(id) && sent && sent.x === at.x && sent.y === at.y)
        }),
      ),
    )
    setSaving(false)
    const all = written.length === moves.length
    setSaid({ text: all ? 'Saved to layout.json' : 'Couldn’t save to layout.json', at: Date.now() })
  }

  // Ctrl or ⌘ and S saves, as in an editor; leaving with moves not saved asks first.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') return
      event.preventDefault()
      void handleSave()
    }
    function onLeave(event: BeforeUnloadEvent) {
      if (unsaved > 0) event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('beforeunload', onLeave)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('beforeunload', onLeave)
    }
  })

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

  const openedNode = document.nodes.find((node) => node.id === opened)

  return (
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
            label="Undo move"
            off={locked || history.past.length === 0}
            onClick={handleUndo}
          >
            <Undo2 />
          </ControlButton>
          <ControlButton
            label="Redo move"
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
        <Button
          type="button"
          size="sm"
          disabled={!canSave}
          onClick={handleSave}
          title="Write the moved nodes to layout.json"
        >
          {saving ? 'Saving…' : unsaved > 0 ? `Save (${unsaved})` : 'Save'}
        </Button>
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
      {openedNode && !full && (
        <Panel position="top-right">
          <LocalNodeDetails node={openedNode} onClose={handleCloseDetails} />
        </Panel>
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
  )
}
