import {
  codeFieldsOf,
  hiddenFields,
  isBuiltinNodeType,
  jsonFieldsOf,
  nodeExpressionProblems,
  type NamedNodes,
  type NameStyle,
  type NodeDefinition,
  type ArtifactIR,
  type ExpressionScope,
  type FieldExpressionProblem,
  type NodeId,
  type WorkflowIR,
  type WorkflowNode,
} from '@awaitstep/ir'
import { computeVarNames } from './context.js'
import { graphScopeOf } from './input-names.js'
import type { SourceDiagnostic } from './types.js'

/**
 * Each node's place in the order generated code runs the graph (a
 * topological order). An expression check falls back on it where the graph
 * cannot be read for scopes (`graphScopeOf`): a node may then name any node
 * earlier in it. A node on a cycle has no place.
 */
export function topologicalRanks(
  nodes: readonly { id: string }[],
  edges: readonly { source: string; target: string }[],
): Map<string, number> {
  const next = new Map<string, string[]>()
  const inDegree = new Map<string, number>()
  for (const node of nodes) {
    next.set(node.id, [])
    inDegree.set(node.id, 0)
  }
  for (const edge of edges) {
    if (!next.has(edge.source) || !inDegree.has(edge.target)) continue
    next.get(edge.source)!.push(edge.target)
    inDegree.set(edge.target, inDegree.get(edge.target)! + 1)
  }
  const queue = [...inDegree].filter(([, degree]) => degree === 0).map(([id]) => id)
  const ranks = new Map<string, number>()
  for (let at = 0; at < queue.length; at++) {
    const current = queue[at]!
    ranks.set(current, at)
    for (const target of next.get(current) ?? []) {
      const degree = inDegree.get(target)! - 1
      inDegree.set(target, degree)
      if (degree === 0) queue.push(target)
    }
  }
  return ranks
}

/** Node ids by the variable name generated code gives each node (`fetch_user`). */
export function nodeIdsByVarName(of: NamedNodes | NamedNodes['nodes']): Map<string, string> {
  const byName = new Map<string, string>()
  for (const [id, name] of computeVarNames(of)) byName.set(name, id)
  return byName
}

/** What each node's expressions may name: built once for a graph, read per node. */
export interface ExpressionScopes {
  scopeOf(nodeId: NodeId): ExpressionScope
}

/** The graph the scopes are of, whole: what says which names `{{inputs.name}}` may read. */
export interface ExpressionGraphShape {
  nodes: readonly WorkflowNode[]
  edges?: WorkflowIR['edges']
  entryNodeId?: string | null
  kind?: string
  nameStyle?: NameStyle | undefined
}

/**
 * `graph` is the same graph with its nodes whole: given, a `{{step.field}}` or an `{{inputs.name}}`
 * is held to what the generated code has in scope where the node runs (`graphScopeOf`). Without
 * it, or for a graph that cannot be read in order, a step is held to running earlier and any
 * `inputs` name passes.
 */
export function expressionScopes(
  nodes: readonly { id: string; name: string }[],
  edges: readonly { source: string; target: string }[],
  graph?: ExpressionGraphShape,
): ExpressionScopes {
  const ranks = topologicalRanks(nodes, edges)
  const allNodeIds = new Set(nodes.map((node) => node.id))
  const idByName = nodeIdsByVarName({ nodes, nameStyle: graph?.nameStyle })
  const twoNodes =
    graph?.nameStyle === 'lowercase'
      ? new Set(
          [...idByName].flatMap(([name, id]) =>
            allNodeIds.has(name) && name !== id ? [name] : [],
          ),
        )
      : undefined
  // Read only when an expression asks for a name: a graph with no expressions pays nothing.
  const scope =
    graph &&
    graphScopeOf({
      nodes: [...graph.nodes],
      nameStyle: graph.nameStyle,
      ...(graph.edges && { edges: graph.edges }),
      ...(graph.entryNodeId && { entryNodeId: graph.entryNodeId }),
      ...(graph.kind && { kind: graph.kind }),
    })
  return {
    scopeOf(nodeId) {
      const own = ranks.get(nodeId)
      const earlier = (id: string) => {
        const rank = ranks.get(id)
        return own !== undefined && rank !== undefined && rank < own
      }
      return {
        nodeId,
        allNodeIds,
        idByName,
        ...(twoNodes?.size && { twoNodes }),
        ...(scope?.reached(nodeId) && {
          inputNames: {
            has: (name: string) => scope.at(nodeId).has(name),
            gap: (name: string) => scope.at(nodeId).gap?.(name),
          },
        }),
        upstream: {
          has: (id: string) => {
            // A node the entry does not reach has no scope: it is reported as unconnected.
            if (!scope?.exact || !scope.reached(nodeId)) return earlier(id)
            const name = scope.varOf(id)
            return name !== undefined && scope.at(nodeId).has(name)
          },
          gap: (id: string) => {
            // A node that runs after this one is said to: nothing more to explain.
            if (!scope?.exact || !scope.reached(nodeId) || scope.later(nodeId, id)) {
              return undefined
            }
            const name = scope.varOf(id)
            if (name === undefined) return { kind: 'no-value' }
            return scope.at(nodeId).gap?.(name) ?? { kind: 'out-of-reach' }
          },
        },
      }
    },
  }
}

/** A field problem with the node it is on. */
export interface NodeExpressionProblem extends FieldExpressionProblem {
  nodeId: NodeId
  nodeName: string
}

/**
 * Every `{{ … }}` in the graph that wouldn't work: one that isn't a valid
 * expression, or reads a node or a name the generated code does not have
 * where the node runs (missing, later, the node itself, or not on every path
 * to it). The one check the editors, the canvas's validation and a deploy
 * all run.
 */
export function graphExpressionProblems(
  ir: Pick<ArtifactIR, 'nodes' | 'edges' | 'nameStyle'> &
    Partial<Pick<ArtifactIR, 'entryNodeId' | 'kind'>>,
  definitionOf?: (type: string) => Pick<NodeDefinition, 'configSchema'> | undefined,
): NodeExpressionProblem[] {
  const scopes = expressionScopes(ir.nodes, ir.edges, ir)
  // A node whose definition isn't known (not installed) is reported as such
  // elsewhere; without its schema its code fields can't be told apart.
  const known = (type: string) => !definitionOf || isBuiltinNodeType(type) || !!definitionOf(type)
  return ir.nodes.flatMap((node) => {
    if (!known(node.type)) return []
    const definition = definitionOf?.(node.type)
    return nodeExpressionProblems(
      node.data,
      scopes.scopeOf(node.id),
      codeFieldsOf(definition?.configSchema, node.type),
      node.type,
      hiddenFields(definition?.configSchema, node.data),
      jsonFieldsOf(definition?.configSchema),
    ).map((problem) => ({
      ...problem,
      nodeId: node.id,
      nodeName: node.name,
    }))
  })
}

/** At most this many diagnostics are listed; past it, one more line says there may be others. */
const SHOWN_DIAGNOSTICS = 50

/**
 * The same, as diagnostics a prepare reports: "<node>: <problem>". Listed up
 * to a limit, so a response never grows past what the request sent.
 */
export function expressionDiagnostics(
  ir: Pick<ArtifactIR, 'nodes' | 'edges' | 'nameStyle'> &
    Partial<Pick<ArtifactIR, 'entryNodeId' | 'kind'>>,
  definitionOf?: (type: string) => Pick<NodeDefinition, 'configSchema'> | undefined,
): SourceDiagnostic[] {
  const problems = graphExpressionProblems(ir, definitionOf)
  const listed: SourceDiagnostic[] = problems.slice(0, SHOWN_DIAGNOSTICS).map((problem) => ({
    source: 'ir',
    nodeId: problem.nodeId,
    message: `${problem.nodeName}: ${problem.message}`,
  }))
  // Problems are already capped per value and per node, so a count would
  // undercount: past the limit, say only that there may be more.
  if (problems.length >= SHOWN_DIAGNOSTICS) {
    listed.push({ source: 'ir', message: 'Fix these first: more expressions may need fixing.' })
  }
  return listed
}
