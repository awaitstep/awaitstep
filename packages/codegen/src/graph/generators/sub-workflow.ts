import { subWorkflowDefinition, visibleFields } from '@awaitstep/ir'
import type { WorkflowNode } from '@awaitstep/ir'
import {
  derivedStepLabel,
  subWorkflowInstanceVar,
  type GenerateMode,
  type GenerationContext,
} from '../internal.js'

/**
 * A call to another deployed workflow, provider-neutrally. The generated code
 * asks the runtime adapter to start the child and, when asked, to read its
 * status inside a retrying step. Provider specifics (a Cloudflare binding
 * name, a Temporal namespace, …) arrive through the node's `params` object;
 * the provider adapter reads only its own key.
 */
export function generateSubWorkflow(
  node: WorkflowNode,
  ctx: GenerationContext,
  mode: GenerateMode = 'workflow',
): string {
  const varName = ctx.varName(node.id)
  const workflowId = String(node.data.workflowId ?? '').trim()
  const exportName = optionalString(node.data.workflowName)
  const input = optionalString(node.data.input)
  // The generated code's own reading: only an explicit false means start-and-return.
  const waitForCompletion = node.data.waitForCompletion !== false
  // Not waiting hides Timeout: its value stays on the node but is not emitted.
  // Validation holds waitForCompletion to a boolean, so this reads it as the
  // checks do.
  const visible = visibleFields(subWorkflowDefinition, node.data)
  const timeout = Object.hasOwn(visible, 'timeout') ? optionalString(node.data.timeout) : undefined
  const params = recordOf(node.data.params)

  const options = callOptions([
    ['workflow', JSON.stringify(workflowId)],
    ['exportName', exportName && JSON.stringify(exportName)],
    ['input', input],
    ['waitForCompletion', String(waitForCompletion)],
    ['timeout', timeout && JSON.stringify(timeout)],
    ['params', params && JSON.stringify(params)],
  ])

  // A function has no durable step runner; the adapter call runs inline.
  if (mode === 'script') {
    return `const ${varName} = await flow.startWorkflow(${options});`
  }

  const instanceVar = subWorkflowInstanceVar(varName)
  const lines = [
    `const ${instanceVar} = await flow.step("${derivedStepLabel(node, 'create')}", () => flow.startWorkflow(${options}));`,
  ]
  if (!waitForCompletion) {
    lines.push(`const ${varName} = ${instanceVar};`)
    return lines.join('\n')
  }

  const statusCall = `flow.workflowStatus(${instanceVar}.instanceId, ${options})`
  lines.push(
    `const ${varName} = await flow.step("${derivedStepLabel(node, 'await')}", {`,
    `  retries: { limit: 60, delay: "5 seconds", backoff: "linear" },`,
    `}, async () => {`,
    `  const status = await ${statusCall};`,
    `  if (status.status === "complete" || status.status === "succeeded") return status.output;`,
    `  if (status.status === "errored" || status.status === "failed" || status.status === "terminated" || status.status === "cancelled") {`,
    `    throw new Error(status.error?.message ?? "Sub-workflow failed");`,
    `  }`,
    `  throw new Error("Still running");`,
    `});`,
  )
  return lines.join('\n')
}

function callOptions(entries: Array<[string, string | undefined | false]>): string {
  return `{ ${entries
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([key, value]) => `${key}: ${value}`)
    .join(', ')} }`
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}
