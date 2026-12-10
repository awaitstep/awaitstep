import type { WorkflowNode } from '@awaitstep/ir'
import {
  derivedStepLabel,
  subWorkflowInstanceVar,
  type GenerateMode,
  type GenerationContext,
} from '@awaitstep/codegen'
import { awaitstepWorkerName } from '../../naming.js'

/**
 * @deprecated The builtin set now uses the provider-neutral generator in
 * `@awaitstep/codegen`; this Cloudflare-shaped emitter is kept for callers
 * that build bundles directly and is not registered.
 */
export function generateSubWorkflow(
  node: WorkflowNode,
  ctx: GenerationContext,
  mode: GenerateMode = 'workflow',
): string {
  const className = String(node.data.workflowName ?? '')
  const bindingName = classNameToUpperSnake(className)
  // The name is config text: quote it wherever it lands in emitted source.
  const bindingLiteral = JSON.stringify(bindingName)
  const input = node.data.input as string | undefined
  const waitForCompletion = node.data.waitForCompletion !== false
  const instanceVar = subWorkflowInstanceVar(ctx.varName(node.id))
  const paramsArg = input ? `, params: ${input}` : ''

  if (mode === 'script') {
    // Scripts can't poll for completion (no durable runtime). Fire-and-forget:
    // a single `const X = await env.X.create(...)` whose value is the
    // WorkflowInstance handle (callers can read `.id`, `.status()`, etc).
    return `const ${ctx.varName(node.id)} = await env[${bindingLiteral}].create({ id: crypto.randomUUID()${paramsArg}, retention: AWAITSTEP_RETENTION });`
  }

  const lines: string[] = ['import { workflow } from "#awaitstep/cloudflare";']

  // Step 1: Create child workflow instance
  lines.push(
    `const ${instanceVar} = await flow.step("${derivedStepLabel(node, 'create')}", async () => {`,
  )
  lines.push(
    `  const instance = await workflow(env, ${bindingLiteral}).create({ id: crypto.randomUUID()${paramsArg}, retention: AWAITSTEP_RETENTION });`,
  )
  lines.push(`  return { instanceId: instance.id };`)
  lines.push(`});`)

  if (waitForCompletion) {
    // Step 2: Poll until child completes
    const resultVar = ctx.varName(node.id)
    lines.push('')
    lines.push(`const ${resultVar} = await flow.step("${derivedStepLabel(node, 'await')}", {`)
    lines.push(`  retries: { limit: 60, delay: "5 seconds", backoff: "linear" },`)
    lines.push(`}, async () => {`)
    lines.push(
      `  const instance = await workflow(env, ${bindingLiteral}).get(${instanceVar}.instanceId);`,
    )
    lines.push(`  const status = await instance.status();`)
    lines.push(`  if (status.status === "complete") return status.output;`)
    lines.push(
      `  if (status.status === "errored") throw new NonRetryableError(status.error?.message ?? "Sub-workflow failed");`,
    )
    lines.push(`  throw new Error("Still running");`)
    lines.push(`});`)
  }

  return lines.join('\n')
}

export interface SubWorkflowBinding {
  /** Env binding name, e.g. ONBOARDING_WORKFLOW */
  binding: string
  /** CF workflow name, e.g. onboarding-workflow */
  name: string
  /** Exported workflow class name, e.g. OnboardingWorkflow */
  className: string
  /** The user-provided script name (deployed worker name) */
  scriptName: string
}

/**
 * Convert a PascalCase class name to UPPER_SNAKE_CASE.
 * e.g. "OnboardingWorkflow" → "ONBOARDING_WORKFLOW"
 */
function classNameToUpperSnake(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toUpperCase()
}

/**
 * Convert a PascalCase class name to capitalized kebab-case.
 * e.g. "OnboardingWorkflow" → "Onboarding-Workflow"
 */
function classNameToKebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
}

export function getSubWorkflowBindings(
  nodes: readonly { type: string; data: Record<string, unknown> }[],
): SubWorkflowBinding[] {
  const seen = new Set<string>()
  const bindings: SubWorkflowBinding[] = []
  for (const node of nodes) {
    if (node.type !== 'sub_workflow') continue
    const className = String(node.data.workflowName ?? '')
    const target = String(node.data.workflowId ?? '').trim()
    // An AwaitStep target's Cloudflare workflow is named after its Worker
    // (`awaitstep-<id>`), so the binding points at that id-based name, written
    // as the Worker is; a workflow outside AwaitStep keeps the class-derived
    // kebab name, in the Worker the node names.
    const ours = awaitstepWorkerName(target)
    const params = recordOf(node.data.params)?.['cf']
    const explicit =
      params && typeof params === 'object' ? (params as Record<string, unknown>).binding : undefined
    const binding =
      typeof explicit === 'string' && explicit.trim().length > 0
        ? explicit.trim()
        : className && classNameToUpperSnake(className)
    if (!binding || seen.has(binding)) continue
    seen.add(binding)
    bindings.push({
      binding,
      name: ours ?? classNameToKebab(className),
      className,
      scriptName: ours ?? target,
    })
  }
  return bindings
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}
