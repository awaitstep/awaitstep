import type { Edge } from '@xyflow/react'
import type { WorkflowMetadata, BranchCondition } from '@awaitstep/ir'
import {
  configFields,
  graphHasCycle,
  hiddenFields,
  isBuiltinNodeType,
  isSleepUntilTimestamp,
  invalidOptionFields,
  missingRequiredFields,
  SLEEP_UNTIL_TIMESTAMP_RULE,
  codeFieldsOf,
  graphSizeProblem,
  nodeExpressionProblems,
  SCRIPT_INCOMPATIBLE_NODE_TYPES,
  triggerProblems,
  validateArmsIntoJoins,
  workflowRuleProblems,
  type NodeRegistry,
  type WorkflowTrigger,
  type WorkflowNode,
} from '@awaitstep/ir'
import { generatedCodeProblems, nestedStepProblem } from '@awaitstep/codegen'
import type { FlowNode, WorkflowEnvVar } from '../stores/workflow-store'
import { findEntryNodeId } from './build-ir'
import { TRIGGER_NODE_ID } from './trigger/trigger-view'
import { computeUpstreamSets, nodeIdsByVarName } from './expressions/upstream'
import { z } from 'zod'

export type IssueSeverity = 'error' | 'warning'

export interface PublishIssue {
  severity: IssueSeverity
  nodeId: string | null
  nodeName: string | null
  message: string
}

export interface PublishValidationResult {
  issues: PublishIssue[]
  canPublish: boolean
}

export const EMPTY_WORKFLOW_MESSAGE = 'The workflow is empty. Add a node to start.'

/**
 * True when the empty graph is the only thing standing in the way: every
 * error is the "workflow is empty" one. Settings (name, variables) of a
 * workflow with nothing drawn can still be stored, just not as a version.
 */
export function onlyBlockedByEmptyGraph(result: PublishValidationResult): boolean {
  const errors = result.issues.filter((issue) => issue.severity === 'error')
  return errors.length > 0 && errors.every((issue) => issue.message === EMPTY_WORKFLOW_MESSAGE)
}

export interface WorkflowSettings {
  workflowEnvVars: WorkflowEnvVar[]
}

const workflowEnvVarSchema = z.object({
  name: z.string().min(1, 'Environment variable name is empty'),
  value: z.string(),
})

export const workflowSettingsSchema = z.object({
  workflowEnvVars: z.array(workflowEnvVarSchema),
})

const EVENT_TYPE_PATTERN = /^[a-zA-Z0-9_-]+$/

const UNIT_TO_SECONDS: Record<string, number> = {
  second: 1,
  seconds: 1,
  minute: 60,
  minutes: 60,
  hour: 3600,
  hours: 3600,
  day: 86400,
  days: 86400,
}

const MAX_SECONDS = 365 * 86400

function parseDurationToSeconds(value: string | number): number {
  if (typeof value === 'number') return value
  const match = value.match(/^(\d+)\s*(.+)$/)
  if (!match) return 0
  const amount = Number(match[1])
  const unit = match[2]!.trim().toLowerCase()
  const unitSeconds = UNIT_TO_SECONDS[unit] ?? 0
  return amount * unitSeconds
}

function hasCycle(nodes: FlowNode[], edges: Edge[]): boolean {
  return graphHasCycle(
    nodes.map((node) => node.id),
    edges,
  )
}

function findEntryNode(nodes: FlowNode[], edges: Edge[]): string {
  const targets = new Set(edges.map((e) => e.target))
  const roots = nodes.filter((n) => !targets.has(n.id))
  if (roots.length <= 1) return roots[0]?.id ?? nodes[0]?.id ?? ''

  // Multiple roots — pick the one with the most descendants
  const adj = new Map<string, string[]>()
  for (const n of nodes) adj.set(n.id, [])
  for (const e of edges) adj.get(e.source)?.push(e.target)

  let bestId = roots[0]!.id
  let bestCount = 0
  for (const root of roots) {
    const visited = new Set<string>()
    const queue = [root.id]
    while (queue.length > 0) {
      const id = queue.shift()!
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

function findUnreachableNodes(nodes: FlowNode[], edges: Edge[]): Set<string> {
  if (nodes.length === 0) return new Set()

  const adj = new Map<string, string[]>()
  for (const node of nodes) adj.set(node.id, [])
  for (const edge of edges) {
    adj.get(edge.source)?.push(edge.target)
  }

  const entryId = findEntryNode(nodes, edges)
  const reachable = new Set<string>()
  const queue = [entryId]
  reachable.add(entryId)

  while (queue.length > 0) {
    const current = queue.shift()!
    for (const neighbor of adj.get(current) ?? []) {
      if (!reachable.has(neighbor)) {
        reachable.add(neighbor)
        queue.push(neighbor)
      }
    }
  }

  const unreachable = new Set<string>()
  for (const node of nodes) {
    if (!reachable.has(node.id)) unreachable.add(node.id)
  }
  return unreachable
}

export function validateWorkflowForPublish(
  metadata: Pick<WorkflowMetadata, 'name' | 'description'>,
  nodes: FlowNode[],
  edges: Edge[],
  nodeRegistry?: NodeRegistry,
  settings?: WorkflowSettings,
  kind: 'workflow' | 'script' = 'workflow',
  trigger?: WorkflowTrigger | null,
): PublishValidationResult {
  const issues: PublishIssue[] = []

  function add(
    severity: IssueSeverity,
    nodeId: string | null,
    nodeName: string | null,
    message: string,
  ) {
    issues.push({ severity, nodeId, nodeName, message })
  }

  // ── Workflow-level ──
  if (!metadata.name.trim()) {
    add('error', null, null, 'Workflow name is empty')
  }

  // ── Settings validation ──
  if (settings) {
    const result = workflowSettingsSchema.safeParse(settings)
    if (!result.success) {
      for (const issue of result.error.issues) {
        add('error', null, null, issue.message)
      }
    }

    const envVarNames = new Set<string>()
    for (const envVar of settings.workflowEnvVars) {
      if (envVar.name && envVarNames.has(envVar.name)) {
        add(
          'error',
          null,
          null,
          `"${envVar.name}" is used for more than one environment variable. Rename one.`,
        )
      }
      envVarNames.add(envVar.name)
    }
  }

  // The Trigger node's own rules, as the server's save refuses them.
  if (trigger) {
    for (const problem of triggerProblems(trigger)) {
      add('error', TRIGGER_NODE_ID, 'Trigger', problem.message)
    }
  }

  if (nodes.length === 0) {
    add('error', null, null, EMPTY_WORKFLOW_MESSAGE)
    return { issues, canPublish: false }
  }

  // Past the node or connection ceiling the save refuses it, and the checks
  // below walk the whole graph: said alone, first.
  const tooBig = graphSizeProblem({ kind, nodes, edges })
  if (tooBig) {
    add('error', null, null, tooBig.message)
    return { issues, canPublish: false }
  }

  if (hasCycle(nodes, edges)) {
    add(
      'error',
      null,
      null,
      'The workflow loops back on itself. Remove a connection to break the loop.',
    )
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]))
  const unreachable = findUnreachableNodes(nodes, edges)
  for (const nodeId of unreachable) {
    const node = nodeById.get(nodeId)
    add(
      'error',
      nodeId,
      node?.data.irNode.name ?? null,
      'Not connected to the rest of the workflow. Connect it or remove it.',
    )
  }

  // The save refuses an arm leading straight into a join; say so on the node first.
  const armEdges = edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    ...(typeof e.label === 'string' && { label: e.label }),
  }))
  const armNodes = nodes.map((n) => n.data.irNode as WorkflowNode)
  for (const issue of validateArmsIntoJoins({ nodes: armNodes, edges: armEdges })) {
    const name =
      issue.nodeId === undefined ? null : (nodeById.get(issue.nodeId)?.data.irNode.name ?? null)
    add('error', issue.nodeId ?? null, name, issue.message)
  }

  // ── Expression validation setup (topo-sort for upstream tracking) ──
  const allNodeIds = new Set(nodes.map((n) => n.id))
  const upstreamSets = computeUpstreamSets(nodes, edges)
  const idByName = nodeIdsByVarName(nodes.map((n) => ({ id: n.id, name: n.data.irNode.name })))

  // ── Per-node ──
  const LINEAR_TYPES = new Set(['step', 'sleep', 'sleep_until', 'http_request', 'custom'])

  for (const node of nodes) {
    const ir = node.data.irNode
    const name = ir.name
    const id = node.id

    // Cloudflare's rules of Workflows, as the server's save refuses them: a
    // Race node, and in a workflow a condition that changes on a replay or a
    // step timeout over the cap.
    const ruleProblems = workflowRuleProblems(ir as WorkflowNode, kind)
    for (const problem of ruleProblems) {
      // The issue list names the node already.
      add('error', id, name, problem.message.replace(`${name}: `, ''))
    }

    // Missing node definition check (a removed Race node has its own message above)
    if (
      !isBuiltinNodeType(ir.type) &&
      ir.type !== 'race' &&
      nodeRegistry &&
      !nodeRegistry.has(ir.type)
    ) {
      add('error', id, name, `Node type "${ir.type}" isn’t installed.`)
    }

    // A custom or marketplace node's required fields. A warning, so saving
    // goes on while it's being filled in; the server refuses Deploy and Check.
    const definition = isBuiltinNodeType(ir.type) ? undefined : nodeRegistry?.get(ir.type)
    const fields = configFields(definition)
    for (const fieldId of missingRequiredFields(definition, ir.data)) {
      const label = fields[fieldId]?.label ?? fieldId
      add('warning', id, name, `${label} is required`)
    }
    // A value its select doesn't offer hides the fields that depend on it.
    for (const fieldId of invalidOptionFields(definition, ir.data)) {
      const label = fields[fieldId]?.label ?? fieldId
      add('warning', id, name, `${label} isn’t one of its options`)
    }

    // Script-incompatibility check — scripts run in a fetch handler with no
    // durable runtime, so any node that requires one (sleep, sleep_until,
    // wait_for_event) is rejected up-front. Backend enforces the same rule
    // in @awaitstep/ir's validateScript.
    if (kind === 'script' && SCRIPT_INCOMPATIBLE_NODE_TYPES.has(ir.type)) {
      add(
        'error',
        id,
        name,
        `Node type "${ir.type}" needs a durable runtime, and scripts only support stateless steps. Use a workflow instead.`,
      )
    }

    // Linear nodes must have at most 1 outgoing edge
    if (LINEAR_TYPES.has(ir.type)) {
      const outCount = edges.filter((e) => e.source === id).length
      if (outCount > 1) {
        add(
          'error',
          id,
          name,
          `Only one connection can leave this node. Use a Branch node to split.`,
        )
      }
    }

    switch (ir.type) {
      case 'step': {
        if (!ir.name.trim()) add('error', id, name, 'Step name is empty')
        const code = String(ir.data.code ?? '')
        if (!code.trim()) add('error', id, name, 'Step code is empty')
        const nested = nestedStepProblem(ir)
        if (nested) add('error', id, name, nested)
        break
      }

      case 'sleep': {
        const seconds = parseDurationToSeconds(ir.data.duration as string | number)
        if (seconds <= 0) add('error', id, name, 'Duration is 0 or negative')
        if (seconds > MAX_SECONDS) add('error', id, name, 'Duration exceeds 365 days')
        break
      }

      case 'sleep_until': {
        const timestamp = String(ir.data.timestamp ?? '')
        if (!timestamp.trim()) {
          add('error', id, name, 'Timestamp is empty')
        } else if (!isSleepUntilTimestamp(timestamp)) {
          add('error', id, name, `Timestamp ${SLEEP_UNTIL_TIMESTAMP_RULE}`)
        }
        break
      }

      case 'branch': {
        const branches = (ir.data.branches ?? []) as BranchCondition[]
        // A branch with no branches at all isn't useful — it'd emit nothing.
        // A single-branch case (`if (cond) { ... }` with no else) IS valid.
        if (branches.length < 1) {
          add('error', id, name, 'Branch has no conditions')
        }

        const labels = branches.map((b) => b.label)
        const seen = new Set<string>()
        for (const label of labels) {
          if (seen.has(label)) {
            add('error', id, name, `Two branches are labeled "${label}". Give each a unique label.`)
            break
          }
          seen.add(label)
        }

        const outEdges = edges.filter((e) => e.source === id)
        for (const branch of branches) {
          if (branch.condition.trim() && !outEdges.some((e) => e.label === branch.label)) {
            add(
              'error',
              id,
              name,
              `Branch "${branch.label}" has no connection. Connect it or remove the branch.`,
            )
          }
        }

        const lastBranch = branches[branches.length - 1]
        if (lastBranch && lastBranch.condition.trim() !== '') {
          add('warning', id, name, 'Add a last branch with no condition to cover every other case.')
        }
        break
      }

      case 'parallel': {
        const outEdges = edges.filter((e) => e.source === id)
        if (outEdges.length === 0) {
          add(
            'error',
            id,
            name,
            'Nothing is connected to this node. Connect the nodes to run at the same time.',
          )
        } else if (outEdges.length === 1) {
          add(
            'warning',
            id,
            name,
            'Only one node is connected. Connect at least two to run them at the same time.',
          )
        }
        break
      }

      case 'sub_workflow': {
        const workflow = String(ir.data.workflowName ?? '')
        const explicit = (ir.data.params as { cf?: { binding?: unknown } } | undefined)?.cf?.binding
        if (!workflow.trim() && typeof explicit !== 'string') {
          add('warning', id, name, 'Select a workflow to deploy.')
        }
        break
      }

      case 'sub_script': {
        // A warning, not an error: an unconfigured node must stay saveable
        // mid-authoring. The deploy refuses it — the provider derives an Env
        // binding from the script name and cannot do that from nothing.
        const script = String(ir.data.scriptId ?? ir.data.workerName ?? '')
        if (!script.trim()) add('warning', id, name, 'Select a script to deploy.')
        break
      }

      case 'http_request': {
        const url = String(ir.data.url ?? '')
        if (!url.trim()) add('error', id, name, 'URL is empty')
        if (!ir.data.method) add('error', id, name, 'Method is missing')
        break
      }

      case 'wait_for_event': {
        const eventType = String(ir.data.eventType ?? '')
        if (!eventType.trim()) {
          add('error', id, name, 'Event type is empty')
        } else if (!EVENT_TYPE_PATTERN.test(eventType)) {
          add('error', id, name, 'Event type has invalid characters')
        }
        const timeout = ir.data.timeout
        if (timeout === undefined || timeout === '') {
          add('error', id, name, 'Timeout is required')
        } else {
          const seconds = parseDurationToSeconds(timeout as string | number)
          if (seconds <= 0) add('error', id, name, 'Timeout is not a valid duration')
          else if (seconds > MAX_SECONDS) add('error', id, name, 'Timeout exceeds 365 days')
        }
        const outgoing = edges.filter((edge) => edge.source === id)
        const waitLabels = ['onEvent', 'onTimeout', 'then']
        const labels = outgoing.map((edge) => String(edge.label ?? ''))
        if (
          labels.some((label) => !waitLabels.includes(label)) ||
          new Set(labels).size !== labels.length
        ) {
          add(
            'error',
            id,
            name,
            'Wait for Event connects to an on-event path, an on-timeout path and what runs after them',
          )
        }
        const nodeIds = new Set(nodes.map((node) => node.id))
        const onEvent = String(ir.data.onEventNode ?? '')
        const onTimeout = String(ir.data.onTimeoutNode ?? '')
        if (!onEvent) add('error', id, name, 'Choose the node to run when the event arrives')
        else if (!nodeIds.has(onEvent)) add('error', id, name, 'The on-event node no longer exists')
        if (!onTimeout) add('error', id, name, 'Choose the node to run when the wait times out')
        else if (!nodeIds.has(onTimeout))
          add('error', id, name, 'The on-timeout node no longer exists')
        if (onEvent && onEvent === onTimeout) {
          add('error', id, name, 'The on-event and on-timeout nodes must be different')
        }
        break
      }
    }

    // ── Template expressions: well formed, and naming a step that runs before ──
    const scope = { nodeId: id, upstream: upstreamSets.get(id) ?? new Set(), allNodeIds, idByName }
    const fieldDefinition = nodeRegistry?.get(ir.type)
    const codeFields = codeFieldsOf(fieldDefinition, ir.type)
    for (const problem of nodeExpressionProblems(
      ir.data,
      scope,
      codeFields,
      ir.type,
      hiddenFields(fieldDefinition, ir.data),
    )) {
      add('error', id, name, problem.message)
    }
  }

  // ── Names the generated code also binds, and nodes it would run outside their container ──
  if (!hasCycle(nodes, edges)) {
    const irNodes = nodes.map((node) => node.data.irNode)
    const irEdges = edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      ...(edge.label ? { label: String(edge.label) } : {}),
    }))
    const entryNodeId = findEntryNodeId(irNodes, irEdges)
    // The API's save refuses on the same list, in the same words.
    for (const problem of generatedCodeProblems({
      nodes: irNodes,
      edges: irEdges,
      entryNodeId,
      kind,
    })) {
      const node = problem.nodeId ? nodeById.get(problem.nodeId) : undefined
      add('error', problem.nodeId ?? null, node?.data.irNode.name ?? null, problem.message)
    }
  }

  return {
    issues,
    canPublish: !issues.some((i) => i.severity === 'error'),
  }
}
