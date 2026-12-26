import type { Edge } from '@xyflow/react'
import type { NodeType } from '@awaitstep/ir'
import type { FlowNode } from '../stores/workflow-store'
import { callSubtitle } from './canvas/call-target'

export type SimulationStepStatus = 'executed' | 'skipped-instant' | 'event-received' | 'timed-out'

export interface SimulationStep {
  nodeId: string
  nodeName: string
  nodeType: NodeType
  status: SimulationStepStatus
  detail: string
  index: number
}

export interface SimulationPath {
  id: string
  label: string
  steps: SimulationStep[]
  completed: boolean
}

export interface SimulationIssue {
  nodeId: string
  nodeName: string
  message: string
}

export interface SimulationResult {
  paths: SimulationPath[]
  issues: SimulationIssue[]
  nodesVisited: number
  unreachedNodeIds: string[]
  status: 'success' | 'has-issues'
}

const MAX_PATHS = 100

function getStepDetail(node: FlowNode): { status: SimulationStepStatus; detail: string } {
  const ir = node.data.irNode
  switch (ir.type) {
    case 'step':
      return { status: 'executed', detail: `Execute step: ${ir.name}` }
    case 'sleep':
      return { status: 'skipped-instant', detail: `Sleep ${ir.data.duration} (simulated instant)` }
    case 'sleep_until':
      return {
        status: 'skipped-instant',
        detail: `Sleep until ${ir.data.timestamp} (simulated instant)`,
      }
    case 'branch':
      return { status: 'executed', detail: `Evaluate branch: ${ir.name}` }
    case 'parallel':
      return { status: 'executed', detail: `Fan out (all): ${ir.name}` }
    case 'loop':
      return { status: 'executed', detail: `Loop (${ir.data.loopType}): ${ir.name}` }
    case 'try_catch':
      return { status: 'executed', detail: `Try / Catch: ${ir.name}` }
    case 'break':
      return { status: 'executed', detail: `Exit: ${ir.name}` }
    case 'sub_workflow':
      return {
        status: 'executed',
        detail: `Call workflow: ${callSubtitle(ir) || '?'}`,
      }
    case 'sub_script':
      return {
        status: 'executed',
        detail: `Call function: ${String(ir.data.method ?? 'POST')} → ${callSubtitle(ir) || '?'}`,
      }
    case 'http_request':
      return { status: 'executed', detail: `HTTP ${ir.data.method} ${ir.data.url} (simulated)` }
    case 'wait_for_event':
      return {
        status: 'event-received',
        detail: `Wait for event '${ir.data.eventType}' (simulated as received)`,
      }
    default:
      return { status: 'executed', detail: `Execute: ${ir.name} (${ir.type})` }
  }
}

function findSimulationEntry(nodes: FlowNode[], edges: Edge[]): string {
  const targets = new Set(edges.map((e) => e.target))
  const roots = nodes.filter((n) => !targets.has(n.id))
  if (roots.length <= 1) return roots[0]?.id ?? nodes[0]?.id ?? ''

  const adj = new Map<string, string[]>()
  for (const n of nodes) adj.set(n.id, [])
  for (const e of edges) adj.get(e.source)?.push(e.target)

  let bestId = roots[0]!.id
  let bestCount = 0
  for (const root of roots) {
    const visited = new Set<string>()
    const queue = [root.id]
    for (let head = 0; head < queue.length; head++) {
      const id = queue[head]!
      if (!visited.has(id)) {
        visited.add(id)
        for (const n of adj.get(id) ?? []) queue.push(n)
      }
    }
    if (visited.size > bestCount) {
      bestCount = visited.size
      bestId = root.id
    }
  }
  return bestId
}

/**
 * BFS walk from a start node to mark all reachable nodes as visited.
 * Used for container internals (parallel forks, loop body, try/catch paths)
 * that should be marked reachable without creating separate simulation paths.
 */
function walkForReachability(
  startId: string,
  nodeMap: Map<string, FlowNode>,
  outEdges: Map<string, Edge[]>,
  visited: Set<string>,
): void {
  const queue = [startId]
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head]!
    if (visited.has(id)) continue
    visited.add(id)
    for (const edge of outEdges.get(id) ?? []) {
      if (!visited.has(edge.target)) queue.push(edge.target)
    }
  }
}

export function simulateWorkflow(nodes: FlowNode[], edges: Edge[]): SimulationResult {
  const issues: SimulationIssue[] = []
  const paths: SimulationPath[] = []
  const allVisitedNodeIds = new Set<string>()

  if (nodes.length === 0) {
    issues.push({
      nodeId: '',
      nodeName: '',
      message: 'The workflow is empty. Add a node to start.',
    })
    return { paths: [], issues, nodesVisited: 0, unreachedNodeIds: [], status: 'has-issues' }
  }

  const nodeMap = new Map<string, FlowNode>()
  for (const node of nodes) nodeMap.set(node.id, node)

  const outEdges = new Map<string, Edge[]>()
  for (const node of nodes) outEdges.set(node.id, [])
  for (const edge of edges) {
    outEdges.get(edge.source)?.push(edge)
  }

  let pathCount = 0

  // One path at a time, depth first, without recursion so a long chain can't
  // exhaust the stack. The path so far (its nodes, steps and label) is shared
  // and undone when a branch's path is finished, instead of copied per node.
  type Task =
    | {
        kind: 'visit'
        nodeId: string
        continuationId?: string
        branchLabel?: string
        /** Reached because the wait before it timed out. */
        timedOut?: boolean
      }
    | { kind: 'leave'; nodeId: string; labels: number }
  const onPath = new Set<string>()
  const steps: SimulationStep[] = []
  const labelParts: string[] = []
  const tasks: Task[] = []
  const visit = (nodeId: string, continuationId?: string, branchLabel?: string) =>
    tasks.push({ kind: 'visit', nodeId, continuationId, branchLabel })
  const finish = (completed: boolean) => {
    pathCount++
    if (pathCount <= MAX_PATHS) {
      paths.push({
        id: `path-${pathCount}`,
        label: labelParts.join(' → '),
        steps: [...steps],
        completed,
      })
    }
  }

  visit(findSimulationEntry(nodes, edges))
  while (tasks.length > 0) {
    const task = tasks.pop()!
    if (task.kind === 'leave') {
      onPath.delete(task.nodeId)
      steps.pop()
      labelParts.length -= task.labels
      continue
    }
    if (pathCount >= MAX_PATHS) continue
    const { nodeId, continuationId } = task

    const node = nodeMap.get(nodeId)
    if (!node) continue

    // Down the timeout, the wait just before ended another way than it was first told.
    const waited = steps.at(-1)
    if (task.timedOut && waited) {
      steps[steps.length - 1] = {
        ...waited,
        status: 'timed-out',
        detail: waited.detail.replace('simulated as received', 'simulated as timed out'),
      }
    }

    if (onPath.has(nodeId)) {
      issues.push({
        nodeId,
        nodeName: node.data.irNode.name,
        message: `"${node.data.irNode.name}" loops back on itself. Remove a connection to break the loop.`,
      })
      // Finalize incomplete path
      if (task.branchLabel !== undefined) labelParts.push(task.branchLabel)
      finish(false)
      if (task.branchLabel !== undefined) labelParts.pop()
      continue
    }

    onPath.add(nodeId)
    allVisitedNodeIds.add(nodeId)
    const { status, detail } = getStepDetail(node)
    steps.push({
      nodeId,
      nodeName: node.data.irNode.name,
      nodeType: node.data.irNode.type,
      status,
      detail,
      index: steps.length,
    })
    if (task.branchLabel !== undefined) labelParts.push(task.branchLabel)
    labelParts.push(node.data.irNode.name)
    // Undone after everything this node leads to (pushed below, so popped first).
    tasks.push({ kind: 'leave', nodeId, labels: task.branchLabel !== undefined ? 2 : 1 })

    const ir = node.data.irNode
    const nodeOutEdges = outEdges.get(nodeId) ?? []
    const waitArms =
      ir.type === 'wait_for_event'
        ? ['onEvent', 'onTimeout'].flatMap((l) => nodeOutEdges.find((e) => e.label === l) ?? [])
        : []

    if (ir.type === 'branch') {
      const branches = (ir.data.branches ?? []) as { label: string; condition: string }[]
      const connectedBranches = branches.filter((b) =>
        nodeOutEdges.some((e) => e.label === b.label),
      )

      if (connectedBranches.length === 0) {
        if (branches.length > 0) {
          issues.push({
            nodeId,
            nodeName: ir.name,
            message: `Branch "${ir.name}" has no connections out. Connect it or remove it.`,
          })
        }
        finish(false)
      } else {
        // Last pushed runs first: push in reverse to keep the branches' order.
        for (const branch of [...connectedBranches].reverse()) {
          const edge = nodeOutEdges.find((e) => e.label === branch.label)
          if (edge) visit(edge.target, continuationId, `[${branch.label}]`)
        }
      }
    } else if (waitArms.length > 0) {
      // A run takes one of the two: the event came, or the wait timed out.
      for (const arm of waitArms.reverse()) {
        tasks.push({
          kind: 'visit',
          nodeId: arm.target,
          continuationId,
          branchLabel: `[${String(arm.label)}]`,
          timedOut: arm.label === 'onTimeout',
        })
      }
    } else if (ir.type === 'parallel') {
      // Fork edges run concurrently within the SAME path — not separate paths.
      // Walk each fork to mark nodes reachable, then continue from "then".
      const forkEdges = nodeOutEdges.filter((e) => e.label !== 'then')
      const thenEdge = nodeOutEdges.find((e) => e.label === 'then')

      if (forkEdges.length === 0) {
        issues.push({
          nodeId,
          nodeName: ir.name,
          message: `Parallel "${ir.name}" has no connections out. Connect the nodes to run at the same time.`,
        })
      }

      // Walk each fork branch to collect visited nodes (reachability)
      // but don't create separate paths — they're concurrent, not divergent.
      for (const edge of forkEdges) {
        walkForReachability(edge.target, nodeMap, outEdges, allVisitedNodeIds)
      }

      // Continue the current path from "then" (or finalize if no continuation)
      if (thenEdge) visit(thenEdge.target)
      else finish(true)
    } else if (ir.type === 'loop') {
      // Walk body (handles branches inside), then continue from "then".
      // Body paths that hit dead ends jump to the "then" continuation.
      const bodyEdge = nodeOutEdges.find((e) => e.label === 'body')
      const thenTarget = nodeOutEdges.find((e) => e.label === 'then')?.target

      if (bodyEdge) visit(bodyEdge.target, thenTarget)
      else if (thenTarget) visit(thenTarget, continuationId)
      else finish(true)
    } else if (ir.type === 'try_catch') {
      // Walk try/catch/finally for reachability, then continue from "then"
      for (const label of ['try', 'catch', 'finally']) {
        const edge = nodeOutEdges.find((e) => e.label === label)
        if (edge) {
          walkForReachability(edge.target, nodeMap, outEdges, allVisitedNodeIds)
        }
      }
      const thenEdge = nodeOutEdges.find((e) => e.label === 'then')
      if (thenEdge) visit(thenEdge.target)
      else finish(true)
    } else {
      // A linear node or an Exit: follow the first outgoing edge, or jump to
      // the continuation, or finalize.
      if (nodeOutEdges.length > 0) visit(nodeOutEdges[0]!.target, continuationId)
      else if (continuationId) visit(continuationId)
      else finish(true)
    }
  }

  if (pathCount >= MAX_PATHS) {
    issues.push({
      nodeId: '',
      nodeName: '',
      message: `Too many possible paths (limit ${MAX_PATHS}). Simplify the branches.`,
    })
  }

  const unreachedNodeIds = nodes.filter((n) => !allVisitedNodeIds.has(n.id)).map((n) => n.id)

  for (const nodeId of unreachedNodeIds) {
    const node = nodeMap.get(nodeId)
    if (node) {
      issues.push({
        nodeId,
        nodeName: node.data.irNode.name,
        message: `"${node.data.irNode.name}" isn’t connected to the rest of the workflow. Connect it or remove it.`,
      })
    }
  }

  return {
    paths,
    issues,
    nodesVisited: allVisitedNodeIds.size,
    unreachedNodeIds,
    status: issues.length > 0 ? 'has-issues' : 'success',
  }
}
