import { createContext, useCallback, useContext, useMemo } from 'react'
import { customAlphabet } from 'nanoid'
import { useShallow } from 'zustand/react/shallow'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { retargetEdge } from '../../../lib/canvas/node-sides'

const nanoid = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789_', 12)

/** One connection out of the panel's node, as its pickers change it. */
export interface PanelEdge {
  id: string
  target: string
  label?: string
}

/**
 * How the settings' changes land. On the canvas they go to the workflow
 * store; Code passes a writer that records each one as a pending edit.
 */
export interface NodeWriter {
  setField: (nodeId: string, fieldId: string, value: unknown) => void
  rename: (nodeId: string, name: string) => void
  /** The connections out of the node, changed as a list (order kept, new ones last). */
  setOutgoing: (nodeId: string, update: (edges: PanelEdge[]) => PanelEdge[]) => void
  /**
   * The connections are not this writer's to change (they are kept somewhere
   * the settings don't write): the tabs that add, remove or retarget paths
   * are shown read-only.
   */
  fixedConnections?: boolean
}

export const storeWriter: NodeWriter = {
  setField: (nodeId, fieldId, value) =>
    useWorkflowStore.getState().updateNodeField(nodeId, fieldId, value),
  rename: (nodeId, name) => useWorkflowStore.getState().renameNode(nodeId, name),
  setOutgoing: (nodeId, update) => {
    const store = useWorkflowStore.getState()
    if (store.readOnly) return
    const outgoing = store.edges.filter((edge) => edge.source === nodeId)
    const next = update(
      outgoing.map((edge) => ({
        id: edge.id,
        target: edge.target,
        ...(typeof edge.label === 'string' && { label: edge.label }),
      })),
    )
    const byId = new Map(next.map((edge) => [edge.id, edge]))
    const kept = store.edges.flatMap((edge) => {
      if (edge.source !== nodeId) return [edge]
      const updated = byId.get(edge.id)
      if (!updated) return []
      byId.delete(edge.id)
      return [{ ...retargetEdge(edge, updated.target), label: updated.label }]
    })
    const added = [...byId.values()].map((edge) => ({
      id: edge.id,
      source: nodeId,
      target: edge.target,
      ...(edge.label !== undefined && { label: edge.label }),
    }))
    useWorkflowStore.setState({ edges: [...kept, ...added], isDirty: true })
  },
}

export const NodeWriterContext = createContext<NodeWriter>(storeWriter)

export function useNodeWriter(): NodeWriter {
  return useContext(NodeWriterContext)
}

/** The node the settings show: its path pickers connect from it. */
export const PanelNodeContext = createContext<string | null>(null)

/** One connection out of the node set by its label: retargeted, added, or (no target) removed. */
export function withTarget(edges: PanelEdge[], label: string, targetId: string): PanelEdge[] {
  const existing = edges.find((edge) => edge.label === label)
  if (targetId === '') return existing ? edges.filter((edge) => edge !== existing) : edges
  if (existing) {
    return edges.map((edge) => (edge === existing ? { ...edge, target: targetId } : edge))
  }
  return [...edges, { id: nanoid(), target: targetId, label }]
}

/**
 * The panel node's connections by label, and the nodes they can go to.
 * Reads edges and names only, so a drag does not re-render the pickers.
 */
export function usePanelEdges() {
  const nodeId = useContext(PanelNodeContext)
  const { edges, nodes } = useWorkflowStore(useShallow((s) => ({ edges: s.edges, nodes: s.nodes })))
  const writer = useNodeWriter()

  const outgoing = useMemo(() => edges.filter((e) => e.source === nodeId), [edges, nodeId])

  const targetOptions = useMemo(() => {
    const options: { value: string; label: string }[] = []
    for (const n of nodes) {
      if (n.id !== nodeId) options.push({ value: n.id, label: n.data.irNode.name })
    }
    return options
  }, [nodes, nodeId])

  const targetOf = useCallback(
    (label: string) => outgoing.find((e) => e.label === label)?.target ?? '',
    [outgoing],
  )

  const setTarget = useCallback(
    (label: string, targetId: string) => {
      if (!nodeId) return
      writer.setOutgoing(nodeId, (out) => withTarget(out, label, targetId))
    },
    [nodeId, writer],
  )

  const setOutgoing = useCallback(
    (update: (edges: PanelEdge[]) => PanelEdge[]) => {
      if (nodeId) writer.setOutgoing(nodeId, update)
    },
    [nodeId, writer],
  )

  return { nodeId, targetOptions, targetOf, setTarget, setOutgoing }
}
