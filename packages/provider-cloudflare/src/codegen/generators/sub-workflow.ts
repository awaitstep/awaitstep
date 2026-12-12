import { callTargetSide, cloudflareCallParams, pickedCallTarget } from '@awaitstep/ir'
import type { ResolvedCallTargets } from '@awaitstep/codegen'
import { awaitstepCallBinding, workerName } from '../../naming.js'

export interface SubWorkflowBinding {
  /** Env binding name, e.g. AWAITSTEP_WF_abc or CHARGE_CARD */
  binding: string
  /** CF workflow name, e.g. awaitstep-abc or charge-card */
  name: string
  /**
   * The workflow class the target's Worker exports. Unset for an AwaitStep
   * target no deploy resolved (a test session, local dev): the wrangler
   * config leaves such a binding out.
   */
  className?: string
  /** What a refusal calls the target: its AwaitStep name, else its Worker. */
  label?: string
  /** The target's Worker (deployed script name). */
  scriptName: string
}

/**
 * Convert a PascalCase class name to UPPER_SNAKE_CASE.
 * e.g. "OnboardingWorkflow" → "ONBOARDING_WORKFLOW"
 */
export function classNameToUpperSnake(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
}

type CallNode = { type: string; data: Record<string, unknown> }

/**
 * The Env binding a Call Workflow node reaches its target through, or '' when
 * it names none yet: `params.cf.binding` when set; on AwaitStep one derived
 * from the picked id; on Cloudflare one derived from the typed class. The
 * generated runtime's lookup (`cfWorkflowBinding`) follows the same order.
 */
export function subWorkflowBindingName(node: CallNode): string {
  const cf = cloudflareCallParams(node.data)
  if (cf.binding) return cf.binding
  if (callTargetSide(node.data) === 'cloudflare') {
    return cf.className ? classNameToUpperSnake(cf.className) : ''
  }
  const id = pickedCallTarget(node)
  return id ? awaitstepCallBinding('workflow', id) : ''
}

/**
 * One workflow binding per distinct Env name the graph's Call Workflow nodes
 * reach their targets through. An AwaitStep target is bound as `resolved`
 * says it is live on the account (its Worker, workflow name and the class
 * its deploy recorded); without an entry there its names follow the id rule
 * and its class is unknown. A Cloudflare target is bound as typed.
 */
export function getSubWorkflowBindings(
  nodes: readonly CallNode[],
  resolved: ResolvedCallTargets = {},
): SubWorkflowBinding[] {
  const seen = new Set<string>()
  const bindings: SubWorkflowBinding[] = []
  for (const node of nodes) {
    if (node.type !== 'sub_workflow') continue
    const binding = subWorkflowBindingName(node)
    if (!binding || seen.has(binding)) continue
    if (callTargetSide(node.data) === 'cloudflare') {
      const cf = cloudflareCallParams(node.data)
      if (!cf.scriptName || !cf.workflowName) continue
      seen.add(binding)
      bindings.push({
        binding,
        name: cf.workflowName,
        ...(cf.className && { className: cf.className }),
        scriptName: cf.scriptName,
      })
      continue
    }
    const id = pickedCallTarget(node)
    if (!id) continue
    const live = Object.hasOwn(resolved, id) ? resolved[id] : undefined
    seen.add(binding)
    bindings.push({
      binding,
      name: live?.deployedName ?? awaitstepWorkerNameOf(id),
      ...(live?.entryClass && { className: live.entryClass }),
      scriptName: live?.serviceName ?? awaitstepWorkerNameOf(id),
      ...(live?.name && { label: live.name }),
    })
  }
  return bindings
}

/** The Worker (and, since #182, workflow) name an AwaitStep id deploys as, or the id when it has none. */
function awaitstepWorkerNameOf(id: string): string {
  try {
    return workerName(id)
  } catch {
    return id
  }
}
