import { callInputsInUse, subWorkflowDefinition, visibleFields } from '@awaitstep/ir'
import type { WorkflowNode } from '@awaitstep/ir'
import {
  derivedStepLabel,
  subWorkflowInstanceVar,
  type GenerateMode,
  type GenerationContext,
} from '../internal.js'
import { callInputsLiteral, callTargetOptions } from './call-params.js'

/**
 * A call to another deployed workflow, provider-neutrally. The generated code
 * asks the runtime adapter to start the child and, when asked, to wait for it
 * to end (`flow.awaitWorkflow`). On AwaitStep the target is the picked
 * workflow's id; on Cloudflare it is the typed workflow name, with the
 * Worker and class in `params.cf`. Provider specifics arrive through the
 * node's `params` object; the provider adapter reads only its own key.
 */
export function generateSubWorkflow(
  node: WorkflowNode,
  ctx: GenerationContext,
  mode: GenerateMode = 'workflow',
): string {
  const varName = ctx.varName(node.id)
  const { target, params } = callTargetOptions(node, 'workflowName')
  // Set as a form (on AwaitStep), the call sends its inputs; written as code, that code.
  const inputs = callInputsInUse(node)
  const input = inputs ? callInputsLiteral(inputs) : optionalString(node.data.input)
  // The generated code's own reading: only an explicit false means start-and-return. A
  // function never waits (it has no durable sleep), so there the saved setting is ignored.
  const inFunction = mode === 'script'
  const waitForCompletion = !inFunction && node.data.waitForCompletion !== false
  // Not waiting hides Timeout: its value stays on the node but is not emitted.
  // Validation holds waitForCompletion to a boolean, so this reads it as the
  // checks do.
  const visible = visibleFields(subWorkflowDefinition, node.data)
  const timeout = Object.hasOwn(visible, 'timeout') ? optionalString(node.data.timeout) : undefined

  const options = callOptions([
    ['workflow', JSON.stringify(target)],
    ['input', input],
    ['waitForCompletion', !inFunction && String(waitForCompletion)],
    ['timeout', waitForCompletion && timeout && JSON.stringify(timeout)],
    ['params', params && JSON.stringify(params)],
  ])

  // A function has no durable step runner; the adapter call runs inline.
  if (inFunction) {
    return `const ${varName} = await flow.startWorkflow(${options});`
  }

  const read = ctx.isOutputConsumed?.(node.id) ?? true
  const label = derivedStepLabel(node, 'create')
  const start = `await flow.step("${label}", () => flow.startWorkflow(${options}));`
  // Not waiting, the call's value is the started instance: one name, or none (and nothing saved)
  // when nothing reads it.
  if (!waitForCompletion) {
    if (read) return `const ${varName} = ${start}`
    return `await flow.step("${label}", async () => { await flow.startWorkflow(${options}); });`
  }

  // Read, sleep, read again until the child ends or "Give up after" has passed (the runtime's
  // `awaitWorkflow`): steps that read its status, sleeps that cost no step between them.
  const instanceVar = subWorkflowInstanceVar(varName)
  const declare = read ? `const ${varName} = ` : ''
  return [
    `const ${instanceVar} = ${start}`,
    `${declare}await flow.awaitWorkflow("${derivedStepLabel(node, 'await')}", ${instanceVar}.instanceId, ${options});`,
  ].join('\n')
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
