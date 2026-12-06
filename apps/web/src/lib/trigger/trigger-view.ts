import type { Edge, NodeChange } from '@xyflow/react'
import { triggerProblems, type WorkflowTrigger } from '@awaitstep/ir'
import type { FlowNode } from '../../stores/workflow-store'
import { HANDLE_ID } from '../canvas/node-sides'
import { findEntryNodeId } from '../build-ir'

/**
 * The Trigger node is not a graph node: the document keeps it as
 * `ir.trigger`. The canvas draws it as a view node above the entry, joined to
 * it, under an id no graph node can have.
 */
export const TRIGGER_NODE_ID = '__trigger__'

/** How far above the entry node the Trigger node sits. */
const TRIGGER_GAP = 120

export function isTriggerNodeId(id: string | null | undefined): boolean {
  return id === TRIGGER_NODE_ID
}

/** One line of what the trigger does: `POST · 2 inputs · 1 schedule`. */
export function triggerSummary(trigger: WorkflowTrigger): string {
  const parts: string[] = [trigger.http ? trigger.http.method : 'No HTTP']
  const inputs = trigger.inputs.length
  if (inputs > 0) parts.push(`${inputs} input${inputs === 1 ? '' : 's'}`)
  const schedules = trigger.schedules?.length ?? 0
  if (schedules > 0) parts.push(`${schedules} schedule${schedules === 1 ? '' : 's'}`)
  return parts.join(' · ')
}

/** The view node for the trigger, above `entryId` (or the origin on an empty graph). */
export function triggerFlowNode(
  trigger: WorkflowTrigger,
  entryPosition: { x: number; y: number } | null,
  selected: boolean,
  measured?: { width: number; height: number },
): FlowNode {
  const position = entryPosition
    ? { x: entryPosition.x, y: entryPosition.y - TRIGGER_GAP }
    : { x: 0, y: -TRIGGER_GAP }
  return {
    // Kept between renders: React Flow takes a node without it as unmeasured and hides it.
    ...(measured && { measured }),
    id: TRIGGER_NODE_ID,
    type: 'trigger',
    position,
    draggable: false,
    connectable: false,
    selected,
    // The view node's data is the trigger; it carries no IR node.
    data: { trigger } as unknown as FlowNode['data'],
  }
}

/** The edge from the trigger to the entry node, or none without one. */
export function triggerEdge(entryId: string): Edge | null {
  if (!entryId) return null
  return {
    id: `${TRIGGER_NODE_ID}->${entryId}`,
    source: TRIGGER_NODE_ID,
    target: entryId,
    sourceHandle: HANDLE_ID.bottom,
    targetHandle: HANDLE_ID.top,
    selectable: false,
    deletable: false,
  }
}

/**
 * Splits React Flow's node changes into the graph's and the Trigger node's:
 * the graph never sees the view node, and removing it removes the trigger.
 */
export function splitTriggerChanges(changes: NodeChange<FlowNode>[]): {
  graph: NodeChange<FlowNode>[]
  removed: boolean
  /** The size React Flow measured the Trigger node at, when this batch says. */
  measured?: { width: number; height: number }
} {
  const graph: NodeChange<FlowNode>[] = []
  let removed = false
  let measured: { width: number; height: number } | undefined
  for (const change of changes) {
    const id = 'id' in change ? change.id : undefined
    if (id !== TRIGGER_NODE_ID) {
      graph.push(change)
      continue
    }
    if (change.type === 'remove') removed = true
    if (change.type === 'dimensions' && change.dimensions) measured = change.dimensions
  }
  return { graph, removed, ...(measured && { measured }) }
}

/** The first problem with the trigger, for the node's badge, or null. */
export function triggerIssue(trigger: WorkflowTrigger): string | null {
  return triggerProblems(trigger)[0]?.message ?? null
}

/**
 * A read-only view's Trigger node and its edge to the entry (the Code view's
 * preview), or none without a trigger. The canvas builds its own, keeping
 * selection and the measured size between renders.
 */
export function triggerView(
  trigger: WorkflowTrigger | null | undefined,
  nodes: readonly FlowNode[],
  edges: readonly { source: string; target: string }[],
): { node: FlowNode; edge: Edge | null } | null {
  if (!trigger) return null
  const entryId = findEntryNodeId(nodes, edges)
  const entry = nodes.find((node) => node.id === entryId)
  return {
    node: triggerFlowNode(trigger, entry ? entry.position : null, false),
    edge: entry ? triggerEdge(entry.id) : null,
  }
}
