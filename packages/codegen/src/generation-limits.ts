import {
  graphSizeProblem,
  isArmEdgeOf,
  type ValidationError,
  type WorkflowIR,
  type WorkflowNode,
} from '@awaitstep/ir'
import { collectChain, containerArms, isArmContainer } from './dag.js'
import { joinTarget, prepareContainerContext } from './graph/generators/container-utils.js'
import { GenerateInputError } from './errors.js'

/** The most containers a node may run inside: the code generator recurses once per level. */
export const MAX_CONTAINER_NESTING = 50

/**
 * The most extra copies of nodes the generated code may hold. A merge of a
 * branch's arms (or a wait's paths) is written out inside every arm, so
 * merges one after another double the code each time.
 */
export const MAX_REPEATED_NODES = 2000

/** Said when generating would repeat more than {@link MAX_REPEATED_NODES} nodes. */
export const REPEATED_TOO_MUCH = `Too many paths rejoin one after another: the nodes after each rejoin are repeated in every path, more than ${MAX_REPEATED_NODES} extra copies. Rejoin fewer paths in a row, or move part into a sub-workflow.`

interface Limit {
  /** The node it is reported on; none for a graph that is too big as a whole. */
  node?: WorkflowNode
  path?: string
  message: string
}

/**
 * Where a graph goes past what the code generator can emit: more nodes or
 * connections than the ceilings allow (`graphSizeProblem`), containers
 * nested deeper than {@link MAX_CONTAINER_NESTING} (on the first container
 * too deep), and merges that repeat more than {@link MAX_REPEATED_NODES}
 * nodes (on the container whose merge repeats the most).
 */
function generationLimits(ir: WorkflowIR): Limit[] {
  // Too many nodes or connections is said alone: the walk below is what takes long on such a graph.
  const tooBig = graphSizeProblem(ir)
  if (tooBig) return [{ path: tooBig.path, message: tooBig.message }]
  const arms = containerArms(ir)
  const nodeById = new Map(ir.nodes.map((node) => [node.id, node]))
  const armCount = new Map<string, number>()
  for (const edge of ir.edges) {
    const source = nodeById.get(edge.source)
    if (source && isArmEdgeOf(source.type, edge.label)) {
      armCount.set(source.id, (armCount.get(source.id) ?? 0) + 1)
    }
  }
  // A wait's selectors name its paths even with no edge, and the emitter
  // follows them: they nest like arms.
  const fieldOwner = new Map<string, string>()
  for (const node of ir.nodes) {
    if (node.type !== 'wait_for_event') continue
    for (const field of ['onEventNode', 'onTimeoutNode']) {
      const target = node.data[field]
      if (typeof target === 'string' && nodeById.has(target) && !arms.has(target)) {
        fieldOwner.set(target, node.id)
      }
    }
  }
  const ownerOf = (id: string) => arms.get(id)?.owner ?? fieldOwner.get(id)
  const merges = mergeCopies(ir)

  const depth = new Map<string, number>()
  const copies = new Map<string, number>()
  const measure = (id: string): void => {
    // Up the owners to one already measured (or the top), then back down.
    const chain: string[] = []
    const seen = new Set<string>()
    let current: string | undefined = id
    while (current !== undefined && !depth.has(current) && !seen.has(current)) {
      seen.add(current)
      chain.push(current)
      current = ownerOf(current)
    }
    let level = current !== undefined ? (depth.get(current) ?? 0) : -1
    let times = current !== undefined ? (copies.get(current) ?? 1) : 1
    for (let i = chain.length - 1; i >= 0; i--) {
      const member = chain[i]!
      const owner = ownerOf(member)
      if (owner === undefined) {
        level = 0
        times = 1
      } else {
        level += 1
        const merge = merges.get(member)
        if (merge?.owner === owner) times *= merge.times
        else if (arms.get(member)?.merge) times *= Math.max(1, armCount.get(owner) ?? 1)
      }
      depth.set(member, level)
      copies.set(member, times)
    }
  }

  const limits: Limit[] = []
  let repeated = 0
  let worst: { node: WorkflowNode; copies: number } | undefined
  for (const node of ir.nodes) {
    measure(node.id)
    if (isArmContainer(node.type) && depth.get(node.id) === MAX_CONTAINER_NESTING) {
      limits.push({
        node,
        message: `"${node.name}" sits inside ${MAX_CONTAINER_NESTING} other containers, the most there can be. Flatten them, or move the inner part into a sub-workflow.`,
      })
    }
    const times = copies.get(node.id)!
    repeated += times - 1
    const mergeOwner = merges.get(node.id)?.owner ?? (arms.get(node.id)?.merge && ownerOf(node.id))
    if (mergeOwner && (!worst || times > worst.copies)) {
      worst = { node: nodeById.get(mergeOwner)!, copies: times }
    }
  }
  if (repeated > MAX_REPEATED_NODES && worst) {
    limits.push({
      node: worst.node,
      message: `Too many paths rejoin one after another up to "${worst.node.name}": the nodes after each rejoin are repeated in every path, ${repeated} extra copies (at most ${MAX_REPEATED_NODES}). Rejoin fewer paths in a row, or move part into a sub-workflow.`,
    })
  }
  return limits
}

/**
 * The nodes a branch or a wait writes into each of its paths, by the
 * emitter's own rule (`joinTarget`): the chain from where the paths meet,
 * written once per path that has a node, including a path that leads
 * straight into the meeting node (which `containerArms` does not mark as a
 * merge), and the chain two paths both start at. Keyed by node: the container and how many times it writes it.
 */
function mergeCopies(ir: WorkflowIR): Map<string, { owner: string; times: number }> {
  const containers = prepareContainerContext(ir)
  const merges = new Map<string, { owner: string; times: number }>()
  for (const node of ir.nodes) {
    const paths = pathTargets(node, containers.edgeLabels.get(node.id))
    if (paths === null) continue
    const filled = paths.filter((target) => target.length > 0)
    const join = joinTarget(containers, paths)
    // Two paths that name one node with no meeting point (a wait's two
    // selectors) each write that node's chain too.
    const written: [string, number][] = join
      ? [[join.id, filled.length]]
      : [...countOf(filled)].filter(([, times]) => times > 1)
    for (const [start, times] of written) {
      for (const member of collectChain(
        start,
        containers.adj,
        containers.inDegree,
        containers.nodeMap,
        containers.edgeLabels,
      )) {
        if (!merges.has(member.id)) merges.set(member.id, { owner: node.id, times })
      }
    }
  }
  return merges
}

/** How many times each value occurs, in one pass. */
function countOf(values: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return counts
}

/**
 * The node each path of a branch or a wait starts at, as its generator picks
 * them ('' for a path with none); null for any other node.
 */
function pathTargets(
  node: WorkflowNode,
  labels: Map<string, string | undefined> | undefined,
): string[] | null {
  // The first target per label, as the generators' own scan finds it: one pass, not one per path.
  const targetOf = new Map<string, string>()
  for (const [target, edgeLabel] of labels ?? []) {
    if (edgeLabel !== undefined && !targetOf.has(edgeLabel)) targetOf.set(edgeLabel, target)
  }
  const byLabel = (label: string): string => targetOf.get(label) ?? ''
  if (node.type === 'branch') {
    const branches = (node.data.branches ?? []) as { label?: unknown }[]
    return branches.map((branch) => byLabel(String(branch.label ?? '')))
  }
  if (node.type === 'wait_for_event') {
    const field = (name: string): string => {
      const value = node.data[name]
      return typeof value === 'string' ? value : ''
    }
    return [
      field('onEventNode') || byLabel('onEvent'),
      field('onTimeoutNode') || byLabel('onTimeout'),
    ]
  }
  return null
}

/** {@link generationLimits} as validation problems, for save, Check and deploy. */
export function generationLimitProblems(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId'> & { kind?: string },
): ValidationError[] {
  return generationLimits(ir as WorkflowIR).map(({ node, path, message }) =>
    node ? { path: `nodes.${node.id}`, nodeId: node.id, message } : { path: path ?? '', message },
  )
}

/**
 * Throws the first of {@link generationLimits}. Called before any generation
 * work, which would otherwise run out of stack or memory on such a graph.
 */
export function assertGenerationLimits(ir: WorkflowIR): void {
  const first = generationLimits(ir)[0]
  if (first) throw new GenerateInputError(first.message)
}
