import { IR_VERSION, type NameStyle } from '@awaitstep/ir'
import type { EnvDeclaration, WorkflowNode, WorkflowRuntime } from '@awaitstep/ir'
import { splitSecretName } from './env-var-parser'
import { pinnedSides } from './canvas/node-sides'
import type { useWorkflowStore } from '../stores/workflow-store'

type StoreState = ReturnType<typeof useWorkflowStore.getState>

export function findEntryNodeId(
  nodes: readonly { id: string }[],
  edges: readonly { source: string; target: string }[],
): string {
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
    let count = 0
    const visited = new Set<string>()
    const queue = [root.id]
    while (queue.length > 0) {
      const id = queue.shift()!
      if (visited.has(id)) continue
      visited.add(id)
      count++
      for (const n of adj.get(id) ?? []) queue.push(n)
    }
    if (count > bestCount) {
      bestCount = count
      bestId = root.id
    }
  }
  return bestId
}

type BuildState = Pick<
  StoreState,
  | 'metadata'
  | 'nodes'
  | 'edges'
  | 'kind'
  | 'nameStyle'
  | 'workflowEnvVars'
  | 'runtimeResources'
  | 'runtimeProvider'
  | 'trigger'
>

/**
 * The runtime block carries what the canvas owns: env declarations (names +
 * secrecy only — never values) and binding declarations. Trigger code and
 * npm dependencies are project files (`handlers.ts`, `package.json`) the
 * canvas only mirrors, so it never writes them into a version — a stale
 * mirror could otherwise resurrect a file the code workspace deleted.
 */
function buildRuntime(state: BuildState): WorkflowRuntime | undefined {
  const env: EnvDeclaration[] = state.workflowEnvVars.flatMap((v) => {
    const { name, isSecret } = splitSecretName(v.name)
    const trimmed = name.trim()
    // A bare "SECRET_" or blank row would export an invalid declaration that
    // the schema rejects on reimport — drop it instead.
    if (!trimmed) return []
    return [{ name: trimmed, ...(isSecret && { secret: true }) }]
  })
  const runtime: WorkflowRuntime = {
    ...(env.length > 0 && { env }),
    ...(state.runtimeResources.length > 0 && { resources: state.runtimeResources }),
    ...(state.runtimeProvider && { provider: state.runtimeProvider }),
  }
  return Object.keys(runtime).length > 0 ? runtime : undefined
}

/**
 * The graph on screen as the checks read it: whole nodes, edges with their labels, and the entry.
 * Without the last two a check cannot tell what runs before a node, or inside which loop or catch.
 */
export function graphOnScreen(
  nodes: readonly { data: { irNode: WorkflowNode } }[],
  edges: readonly { id: string; source: string; target: string; label?: unknown }[],
  kind: 'workflow' | 'script',
  nameStyle: NameStyle,
) {
  const irNodes = nodes.map((node) => node.data.irNode)
  const irEdges = edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    ...(edge.label ? { label: String(edge.label) } : {}),
  }))
  return {
    nodes: irNodes,
    edges: irEdges,
    entryNodeId: findEntryNodeId(irNodes, irEdges),
    kind,
    nameStyle,
  }
}

export function buildIRFromState(state: BuildState) {
  const irNodes = state.nodes.map((n) => ({
    ...n.data.irNode,
    position: n.position ?? n.data.irNode.position,
  }))
  const irEdges = state.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    ...(e.label ? { label: String(e.label) } : {}),
    ...pinnedSides(e),
  }))
  const runtime = buildRuntime(state)
  const base = {
    irVersion: IR_VERSION,
    nameStyle: state.nameStyle,
    metadata: state.metadata,
    nodes: irNodes,
    edges: irEdges,
    entryNodeId: findEntryNodeId(irNodes, irEdges),
    ...(runtime && { runtime }),
    ...(state.trigger && { trigger: state.trigger }),
  }
  if (state.kind === 'script') return { ...base, kind: 'script' as const }
  return base
}
