import { callTargetSide, cloudflareCallParams, pickedCallTarget } from '@awaitstep/ir'
import type { WorkflowNode } from '@awaitstep/ir'

/** The Cloudflare names only the Cloudflare side uses: left on the node when switching, never sent. */
const TYPED_NAMES = ['scriptName', 'workflowName', 'className'] as const

/** The `params.cf` keys AwaitStep reads: sent only as `cloudflareCallParams` trimmed them. */
const KNOWN: ReadonlySet<string> = new Set([...TYPED_NAMES, 'binding', 'retention'])

/**
 * What a call node's generated code names, and the provider params it sends.
 * On AwaitStep the target is the picked id and the typed Cloudflare names
 * (kept on the node from the other side) are left out, so the runtime finds
 * the target by its id; on Cloudflare the target is the typed name and the
 * names travel in `params.cf`.
 */
export function callTargetOptions(
  node: WorkflowNode,
  typedName: 'scriptName' | 'workflowName',
): { target: string; params: Record<string, unknown> | undefined } {
  const params = recordOf(node.data.params) ?? {}
  const onCloudflare = callTargetSide(node.data) === 'cloudflare'
  // The settings AwaitStep reads, trimmed as the deploy reads them: the runtime looks a binding up by
  // what the deploy bound. On AwaitStep the typed names are left out.
  const read: Record<string, string> = {}
  for (const [key, value] of Object.entries(cloudflareCallParams(node.data))) {
    if (value === undefined) continue
    if (!onCloudflare && (TYPED_NAMES as readonly string[]).includes(key)) continue
    read[key] = value
  }
  const others = Object.entries(recordOf(params['cf']) ?? {}).filter(([key]) => !KNOWN.has(key))
  const cf = { ...Object.fromEntries(others), ...read }
  const { cf: _cf, ...rest } = params
  const sent = Object.keys(cf).length > 0 ? { ...rest, cf } : rest
  return {
    target: onCloudflare ? (read[typedName] ?? '') : pickedCallTarget(node),
    params: Object.keys(sent).length > 0 ? sent : undefined,
  }
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}
