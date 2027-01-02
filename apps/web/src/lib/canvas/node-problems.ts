import type { BranchCondition, ConfigSchemaSource, WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import {
  callTargetProblems,
  isSleepUntilTimestamp,
  MAX_LOOP_COUNT,
  SLEEP_UNTIL_TIMESTAMP_RULE,
  visibleFields,
} from '@awaitstep/ir'
import { loopItemProblems, nestedStepProblem, stepModuleProblem } from '@awaitstep/codegen'

/** The problem key of the node's name, in the header: no field id can take it. */
export const NAME_PROBLEM = '#name'

/** Where a node's own problem sits: the node's name, or one of its fields. */
export interface NodeProblem {
  /** A field id, or `NAME_PROBLEM` (the header), `code` (a step's code) or `branches` (a branch's paths). */
  field: string
  message: string
}

/**
 * Fields a node's rules require although its schema does not mark them
 * (the requirement depends on another field): they never read "Optional".
 */
export const RULE_REQUIRED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  loop: ['collection'],
}

/**
 * What stops a node from being left as it is, each with the field it is
 * about, so the settings can mark that field and its tab. The canvas keeps
 * the selection on a node with problems.
 */
export function nodeProblems(node: WorkflowNode, expectedFunctionName?: string): NodeProblem[] {
  const problems: NodeProblem[] = []
  const add = (field: string, message: string) => problems.push({ field, message })
  if (!node.name.trim()) add(NAME_PROBLEM, 'Step name is required')

  switch (node.type) {
    case 'step': {
      const code = String(node.data.code ?? '')
      if (!code.trim()) add('code', 'Step code can’t be empty')
      const nested = nestedStepProblem(node)
      if (nested) add('code', nested)
      const moduleProblem =
        expectedFunctionName !== undefined ? stepModuleProblem(node, expectedFunctionName) : null
      if (moduleProblem) add('code', moduleProblem)
      break
    }
    case 'sleep':
      if (!String(node.data.duration ?? '').trim()) add('duration', 'Duration is required')
      break
    case 'sleep_until': {
      const ts = String(node.data.timestamp ?? '')
      if (!ts.trim()) add('timestamp', 'Timestamp is required')
      else if (!isSleepUntilTimestamp(ts))
        add('timestamp', `Timestamp ${SLEEP_UNTIL_TIMESTAMP_RULE}`)
      break
    }
    case 'http_request':
      if (!String(node.data.url ?? '').trim()) add('url', 'URL is required')
      break
    case 'wait_for_event': {
      const et = String(node.data.eventType ?? '').trim()
      if (!et) add('eventType', 'Event type is required')
      else if (!/^[a-zA-Z0-9_-]+$/.test(et))
        add('eventType', 'Event type contains invalid characters')
      break
    }
    case 'branch': {
      const branches = (node.data.branches ?? []) as BranchCondition[]
      if (branches.length < 1) add('branches', 'At least 1 path is required')
      break
    }
    case 'loop': {
      const loopType = String(node.data.loopType ?? '')
      if (!['forEach', 'while', 'times'].includes(loopType))
        add('loopType', 'Loop type is required')
      if (loopType === 'forEach' && !String(node.data.collection ?? '').trim())
        add('collection', 'Collection expression is required for forEach loops')
      if (loopType === 'times') {
        const count = Number(node.data.count ?? 0)
        if (count < 1) add('count', 'Count must be at least 1')
        else if (count > MAX_LOOP_COUNT) add('count', `Count must be at most ${MAX_LOOP_COUNT}`)
      }
      break
    }
    case 'sub_workflow':
    case 'sub_script':
      // The pick on AwaitStep, or the names typed on Cloudflare: what the save and deploy check too.
      for (const problem of callTargetProblems(node)) add(problem.field, problem.message)
      if (node.type === 'sub_script' && !String(node.data.url ?? '').trim()) {
        add('url', 'Enter the path to call, such as /.')
      }
      break
  }
  return problems
}

/**
 * A loop's item variable against the rest of the graph, in the words a save
 * refuses it with. Not one of `nodeProblems`: renaming the other step fixes
 * it too, so it must not keep the selection on the loop.
 */
export function loopItemProblem(
  graph: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'>,
  loopId: string,
): NodeProblem[] {
  const found = loopItemProblems(graph).find((problem) => problem.nodeId === loopId)
  return found ? [{ field: 'itemVar', message: found.message }] : []
}

/** A node's problems as messages: what the leave check shows the first of. */
export function validateNode(node: WorkflowNode, expectedFunctionName?: string): string[] {
  return nodeProblems(node, expectedFunctionName).map((problem) => problem.message)
}

/**
 * A shown number field set outside its schema's `min`/`max` (a loop's Most
 * iterations, a custom node's number), so the field and its tab are marked
 * before a save refuses it.
 */
export function rangeProblems(
  node: WorkflowNode,
  configSchema: ConfigSchemaSource | undefined,
): NodeProblem[] {
  if (!configSchema) return []
  const problems: NodeProblem[] = []
  for (const [id, field] of Object.entries(visibleFields(configSchema, node.data))) {
    const value = node.data[id]
    if (field.type !== 'number' || typeof value !== 'number') continue
    const { min, max } = field.validation ?? {}
    if (min !== undefined && value < min)
      problems.push({ field: id, message: `${field.label} must be at least ${min}` })
    else if (max !== undefined && value > max)
      problems.push({ field: id, message: `${field.label} must be at most ${max}` })
  }
  return problems
}
