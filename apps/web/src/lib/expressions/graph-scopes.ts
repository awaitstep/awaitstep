import { expressionScopes, type ExpressionScopes } from '@awaitstep/codegen'
import type { WorkflowNode } from '@awaitstep/ir'
import { graphOnScreen } from '../build-ir'

type ScreenEdges = Parameters<typeof graphOnScreen>[1]
type Kind = Parameters<typeof graphOnScreen>[2]

const built = new WeakMap<
  readonly WorkflowNode[],
  WeakMap<ScreenEdges, Partial<Record<Kind, ExpressionScopes>>>
>()

/**
 * What each node's fields may read in the graph on screen: one for the graph however many fields
 * ask. Keyed on the IR nodes (`useIrNodes`), which keep their identity while nodes are dragged, so
 * moving a node does not work the scopes out again.
 */
export function scopesOnScreen(
  irNodes: readonly WorkflowNode[],
  edges: ScreenEdges,
  kind: Kind,
): ExpressionScopes {
  let byEdges = built.get(irNodes)
  if (!byEdges) built.set(irNodes, (byEdges = new WeakMap()))
  let byKind = byEdges.get(edges)
  if (!byKind) byEdges.set(edges, (byKind = {}))
  const known = byKind[kind]
  if (known) return known
  const graph = graphOnScreen(
    irNodes.map((irNode) => ({ data: { irNode } })),
    edges,
    kind,
  )
  return (byKind[kind] = expressionScopes(graph.nodes, graph.edges, graph))
}
