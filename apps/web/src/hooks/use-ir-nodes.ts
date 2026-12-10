import type { WorkflowNode } from '@awaitstep/ir'
import { useWorkflowStore, type FlowNode } from '../stores/workflow-store'

let lastNodes: readonly FlowNode[] | null = null
let lastIrNodes: WorkflowNode[] = []

/**
 * The flow nodes' IR nodes, the same array for as long as each IR node is the
 * same. Worked out once per `nodes` array however many components read it.
 */
function irNodesOf(nodes: readonly FlowNode[]): WorkflowNode[] {
  if (nodes === lastNodes) return lastIrNodes
  lastNodes = nodes
  const same =
    nodes.length === lastIrNodes.length &&
    nodes.every((node, index) => node.data.irNode === lastIrNodes[index])
  if (!same) lastIrNodes = nodes.map((node) => node.data.irNode)
  return lastIrNodes
}

/**
 * The canvas's IR nodes: what each node is and holds, without where it sits.
 * A drag replaces the flow-node objects on every frame but keeps each
 * `irNode`, so this list keeps its identity through position-only changes and
 * work keyed on it (code, bindings, types, generated code) is not redone.
 */
export function useIrNodes(): WorkflowNode[] {
  return useWorkflowStore((s) => irNodesOf(s.nodes))
}

const ORIGIN = { x: 0, y: 0 }

/**
 * IR nodes as the flow nodes `buildIRFromState` takes, for work that never
 * reads positions (code, scope): each sits where its IR node last said.
 */
export function asFlowNodes(irNodes: readonly WorkflowNode[]): FlowNode[] {
  return irNodes.map((irNode) => ({
    id: irNode.id,
    position: irNode.position ?? ORIGIN,
    data: { irNode },
  }))
}
