import { callInputsInUse, subScriptDefinition, visibleFields } from '@awaitstep/ir'
import type { WorkflowNode } from '@awaitstep/ir'
import { stepLabel, type GenerateMode, type GenerationContext } from '../internal.js'
import { callInputsLiteral, callTargetOptions } from './call-params.js'
import { generateStepConfig } from './config.js'
import { FieldExpression } from './custom.js'
import { DEFAULT_STEP_CONFIG, resolveStepConfig } from './step.js'

/**
 * A call to another deployed function/script, provider-neutrally. The runtime
 * adapter receives the target, request shape, and the node's provider-scoped
 * `params`; it maps them to a service binding, an HTTP call, or whatever its
 * runtime offers.
 */
export function generateSubScript(
  node: WorkflowNode,
  ctx: GenerationContext,
  mode: GenerateMode = 'workflow',
): string {
  const varName = ctx.varName(node.id)
  const { target: script, params } = callTargetOptions(node, 'scriptName')
  const method = String(node.data.method ?? 'POST')
  const url =
    node.data.url instanceof FieldExpression ? node.data.url : String(node.data.url ?? '/')
  const headers = recordOf(node.data.headers)
  // A GET or HEAD hides Body: its value stays on the node but is not sent.
  const visible = visibleFields(subScriptDefinition, node.data)
  // Set as a form (on AwaitStep), the body is its inputs, and Body hides; else Body's code.
  const inputs = callInputsInUse(node)
  const body = inputs
    ? callInputsLiteral(inputs)
    : Object.hasOwn(visible, 'body') && typeof node.data.body === 'string'
      ? node.data.body.trim()
      : ''

  const options = callOptions([
    ['script', JSON.stringify(script)],
    ['method', JSON.stringify(method)],
    ['url', textLiteral(url)],
    ['headers', headers && headersLiteral(headers)],
    ['body', body.length > 0 ? body : undefined],
    ['params', params && JSON.stringify(params)],
  ])
  const call = `flow.callScript(${options})`

  if (mode === 'script') return `const ${varName} = await ${call};`

  const config = generateStepConfig(resolveStepConfig(node) ?? DEFAULT_STEP_CONFIG)
  const configArg = config ? `, ${config}` : ''
  // An answer nothing reads gets no `const`; the step still returns it, so the run shows it.
  if (!(ctx.isOutputConsumed?.(node.id) ?? true)) {
    return `await flow.step("${stepLabel(node)}"${configArg}, () => ${call});`
  }
  return `const ${varName} = await flow.step("${stepLabel(node)}"${configArg}, () => ${call});`
}

function callOptions(entries: Array<[string, string | undefined]>): string {
  return `{ ${entries
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([key, value]) => `${key}: ${value}`)
    .join(', ')} }`
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** A string field as JS: a `{{…}}` value is already code; anything else is a plain literal. */
function textLiteral(value: unknown): string {
  return value instanceof FieldExpression ? value.code : JSON.stringify(value)
}

/** The headers object in `JSON.stringify`'s compact shape, with `{{…}}` values as code. */
function headersLiteral(headers: Record<string, unknown>): string {
  const entries = Object.entries(headers)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${JSON.stringify(k)}:${textLiteral(v)}`)
  return `{${entries.join(',')}}`
}
