import { callTargetSide, cloudflareCallParams, pickedCallTarget } from '@awaitstep/ir'
import type { ResolvedCallTargets } from '@awaitstep/codegen'
import { awaitstepCallBinding, workerName } from '../../naming.js'

export interface SubScriptBinding {
  /** Env binding name, e.g. AWAITSTEP_FN_abc or BILLING_WORKER */
  binding: string
  /** The target's Worker (deployed script name). */
  service: string
}

/**
 * Convert a deployed worker name (e.g. `awaitstep-my-script` or `my-worker`)
 * to an UPPER_SNAKE_CASE env binding identifier (`MY_SCRIPT`, `MY_WORKER`).
 *
 * Strips a leading `awaitstep-` prefix when present so generated names stay
 * readable; all hyphens become underscores; non-identifier chars are replaced
 * with underscores. Falls back to the raw name uppercased if stripping yields
 * an empty string.
 *
 * The result is always a usable identifier or the empty string: a name that
 * would start with a digit is prefixed. Empty means the name carried no
 * identifier characters at all — the caller treats that as unset.
 */
export function workerNameToBinding(workerName: string): string {
  if (!workerName.trim()) return ''
  const stripped = workerName.replace(/^awaitstep-/i, '')
  const base = stripped.trim().length > 0 ? stripped : workerName
  const sanitized = base
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
  if (!sanitized) return ''
  return /^[0-9]/.test(sanitized) ? `W_${sanitized}` : sanitized
}

type CallNode = { type: string; data: Record<string, unknown> }

/**
 * The Env binding a Call Function node reaches its target through, or '' when
 * it names none yet: `params.cf.binding` when set; on AwaitStep one derived
 * from the picked id; on Cloudflare one derived from the typed Worker. The
 * generated runtime's lookup (`cfScriptBinding`) follows the same order.
 */
export function subScriptBindingName(node: CallNode): string {
  const cf = cloudflareCallParams(node.data)
  if (cf.binding) return cf.binding
  if (callTargetSide(node.data) === 'cloudflare') {
    return cf.scriptName ? workerNameToBinding(cf.scriptName) : ''
  }
  const id = pickedCallTarget(node)
  return id ? awaitstepCallBinding('script', id) : ''
}

/**
 * One service binding per distinct Env name the graph's Call Function nodes
 * reach their targets through, so several calls to one function share one
 * `services[]` entry. An AwaitStep target is bound to the Worker `resolved`
 * says is live on the account, else to the one its id deploys as; a
 * Cloudflare target to the Worker typed.
 */
export function getSubScriptBindings(
  nodes: readonly CallNode[],
  resolved: ResolvedCallTargets = {},
): SubScriptBinding[] {
  const seen = new Set<string>()
  const bindings: SubScriptBinding[] = []
  for (const node of nodes) {
    if (node.type !== 'sub_script') continue
    const binding = subScriptBindingName(node)
    if (!binding || seen.has(binding)) continue
    const service = serviceOf(node, resolved)
    if (!service) continue
    seen.add(binding)
    bindings.push({ binding, service })
  }
  return bindings
}

function serviceOf(node: CallNode, resolved: ResolvedCallTargets): string {
  if (callTargetSide(node.data) === 'cloudflare') {
    return cloudflareCallParams(node.data).scriptName ?? ''
  }
  const id = pickedCallTarget(node)
  if (!id) return ''
  if (Object.hasOwn(resolved, id)) return resolved[id]!.serviceName
  try {
    return workerName(id)
  } catch {
    return ''
  }
}
