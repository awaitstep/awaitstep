import type { ValidationError } from './types.js'

/**
 * How big a workflow or function may be. The ceilings hold everywhere and
 * never change: past them, generating the code would hold the server (or the
 * editor) busy. The node limit is each organization's own, at or under the
 * node ceiling: a self-hosted install sets it, Cloud takes it from the plan.
 */

/** The most nodes a workflow or function may hold, whatever its organization's limit. */
export const MAX_GRAPH_NODES = 300

/** The most connections a workflow or function may hold, and the most branch conditions. */
export const MAX_GRAPH_EDGES = 1_000

/** The node limit where nothing else sets one. */
export const DEFAULT_NODE_LIMIT = 100

/** The lowest node limit an install may set. */
export const MIN_NODE_LIMIT = 50

/** The highest node limit an install may set: the node ceiling. */
export const MAX_NODE_LIMIT = MAX_GRAPH_NODES

/** Said when a node limit outside the bounds is given. */
export const NODE_LIMIT_RULE = `The node limit must be a whole number from ${MIN_NODE_LIMIT} to ${MAX_NODE_LIMIT}.`

/** Whether `value` is a node limit an install may set. */
export function isNodeLimit(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_NODE_LIMIT &&
    value <= MAX_NODE_LIMIT
  )
}

type GraphKind = 'workflow' | 'script'

function noun(kind: GraphKind): string {
  return kind === 'script' ? 'function' : 'workflow'
}

function plural(count: number, word: string): string {
  return `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`
}

/**
 * A graph past the node or connection ceiling, read before any other check:
 * the rest walk the graph, and on one this big they take as long as
 * generating it. Counts the raw arrays, so it is safe on unparsed input.
 */
export function graphSizeProblem(input: unknown): ValidationError | null {
  const doc = input as { kind?: unknown; nodes?: unknown; edges?: unknown } | null
  const kind: GraphKind = doc?.kind === 'script' ? 'script' : 'workflow'
  const nodes = Array.isArray(doc?.nodes) ? doc.nodes.length : 0
  if (nodes > MAX_GRAPH_NODES) {
    return {
      path: 'nodes',
      message: `A ${noun(kind)} can have at most ${plural(MAX_GRAPH_NODES, 'node')}; this one has ${nodes.toLocaleString('en-US')}. Move part of it into a sub-workflow.`,
    }
  }
  const edges = Array.isArray(doc?.edges) ? doc.edges.length : 0
  if (edges > MAX_GRAPH_EDGES) {
    return {
      path: 'edges',
      message: `A ${noun(kind)} can have at most ${plural(MAX_GRAPH_EDGES, 'connection')}; this one has ${edges.toLocaleString('en-US')}. Move part of it into a sub-workflow.`,
    }
  }
  // Each branch condition is a path the generator writes and looks up: bounded like the connections.
  let conditions = 0
  for (const node of Array.isArray(doc?.nodes) ? (doc.nodes as unknown[]) : []) {
    const branches = (node as { data?: { branches?: unknown } } | null)?.data?.branches
    if (Array.isArray(branches)) conditions += branches.length
  }
  if (conditions > MAX_GRAPH_EDGES) {
    return {
      path: 'nodes',
      message: `A ${noun(kind)} can have at most ${plural(MAX_GRAPH_EDGES, 'branch condition')}; this one has ${conditions.toLocaleString('en-US')}.`,
    }
  }
  return null
}

/**
 * Whether a save of `nodes` nodes goes past the organization's node limit.
 * A document already over a limit that was lowered since still saves while
 * it adds no nodes (`before` is how many the latest version holds, 0 for a
 * first save), so nobody is locked out of fixing it.
 */
export function nodeLimitProblem(
  kind: GraphKind,
  nodes: number,
  limit: number,
  before: number,
): ValidationError | null {
  if (nodes <= limit || nodes <= before) return null
  const over = nodes - Math.max(limit, before)
  const remove =
    before > limit
      ? `It was over the limit already, so a save may not add nodes: remove ${plural(over, 'node')}.`
      : `Remove ${plural(over, 'node')}, or move part of it into a sub-workflow.`
  return {
    path: 'nodes',
    message: `This ${noun(kind)} has ${plural(nodes, 'node')}, and the limit is ${limit}. ${remove}`,
  }
}
