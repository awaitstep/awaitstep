import {
  isArmEdgeOf,
  type ValidationError,
  type WorkflowIR,
  type WorkflowNode,
} from '@awaitstep/ir'
import { containerArms, isArmContainer } from './dag.js'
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
  node: WorkflowNode
  message: string
}

/**
 * Where a graph goes past what the code generator can emit: containers
 * nested deeper than {@link MAX_CONTAINER_NESTING} (on the first container
 * too deep), and merges that repeat more than {@link MAX_REPEATED_NODES}
 * nodes (on the container whose merge repeats the most).
 */
function generationLimits(ir: WorkflowIR): Limit[] {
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
        if (arms.get(member)?.merge) times *= Math.max(1, armCount.get(owner) ?? 1)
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
    const block = arms.get(node.id)
    if (block?.merge && (!worst || times > worst.copies)) {
      worst = { node: nodeById.get(block.owner)!, copies: times }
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

/** {@link generationLimits} as validation problems, for Check and deploy. */
export function generationLimitProblems(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId'>,
): ValidationError[] {
  return generationLimits(ir as WorkflowIR).map(({ node, message }) => ({
    path: `nodes.${node.id}`,
    nodeId: node.id,
    message,
  }))
}

/**
 * Throws the first of {@link generationLimits}. Called before any generation
 * work, which would otherwise run out of stack or memory on such a graph.
 */
export function assertGenerationLimits(ir: WorkflowIR): void {
  const first = generationLimits(ir)[0]
  if (first) throw new GenerateInputError(first.message)
}
