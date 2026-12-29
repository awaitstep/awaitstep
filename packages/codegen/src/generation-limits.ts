import {
  graphSizeProblem,
  type ValidationError,
  type WorkflowIR,
  type WorkflowNode,
} from '@awaitstep/ir'
import { containerArms, isArmContainer } from './dag.js'
import { GenerateInputError } from './errors.js'
import { inlineStepNames } from './inline-declarations.js'

/** The most containers a node may run inside: the code generator recurses once per level. */
export const MAX_CONTAINER_NESTING = 50

/**
 * How many nodes past the graph's own a generation may write before it stops. Every node is
 * written once (what several arms run next is one function they call), so this is a backstop
 * against a generator that would write one again.
 */
export const MAX_REPEATED_NODES = 2000

/** Said when a generation writes more than {@link MAX_REPEATED_NODES} nodes past the graph's own. */
export const REPEATED_TOO_MUCH = `Generating this workflow wrote more than ${MAX_REPEATED_NODES} nodes past the ones it has. Move part of it into a sub-workflow.`

/**
 * The most names one inline step may declare at its top level. Every node after it can read them, so
 * generating a workflow costs nodes × names: a module step keeps its names to itself.
 */
export const MAX_INLINE_STEP_NAMES = 500

/** The most names a workflow's inline steps may declare at their top level, all together. */
export const MAX_INLINE_NAMES = 5000

/** The most code one node may generate, what runs inside it included. */
export const MAX_GENERATED_BYTES = 5_000_000

/**
 * The most code a generation may write in all, counting what each container writes again around its
 * children: nesting copies its children's lines once per level.
 */
export const MAX_WRITTEN_BYTES = 5 * MAX_GENERATED_BYTES

/** Said when a generation writes more than {@link MAX_GENERATED_BYTES} for one node, or {@link MAX_WRITTEN_BYTES} in all. */
export const GENERATES_TOO_MUCH = `This workflow generates too much code (over ${MAX_GENERATED_BYTES / 1_000_000} MB for one node, or ${MAX_WRITTEN_BYTES / 1_000_000} MB in all). Move part of it into a module step or a sub-workflow.`

interface Limit {
  /** The node it is reported on; none for a graph that is too big as a whole. */
  node?: WorkflowNode
  path?: string
  message: string
}

/**
 * Where a graph goes past what the code generator can emit: more nodes or
 * connections than the ceilings allow (`graphSizeProblem`), and containers
 * nested deeper than {@link MAX_CONTAINER_NESTING} (on the first container
 * too deep).
 */
function generationLimits(ir: WorkflowIR): Limit[] {
  // Too many nodes or connections is said alone: the walk below is what takes long on such a graph.
  const tooBig = graphSizeProblem(ir)
  if (tooBig) return [{ path: tooBig.path, message: tooBig.message }]
  // So are too many names: every check after this one reads them at every node.
  const names = nameLimits(ir)
  if (names.length > 0) return names
  const arms = containerArms(ir)
  const nodeById = new Map(ir.nodes.map((node) => [node.id, node]))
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
    for (let i = chain.length - 1; i >= 0; i--) {
      const member = chain[i]!
      level = ownerOf(member) === undefined ? 0 : level + 1
      depth.set(member, level)
    }
  }

  const limits: Limit[] = []
  for (const node of ir.nodes) {
    measure(node.id)
    if (isArmContainer(node.type) && depth.get(node.id) === MAX_CONTAINER_NESTING) {
      limits.push({
        node,
        message: `"${node.name}" sits inside ${MAX_CONTAINER_NESTING} other containers (each place paths rejoin before it counts as one), the most there can be. Flatten them, or move the inner part into a sub-workflow.`,
      })
    }
  }
  return limits
}

/** Inline steps that declare more top-level names than {@link MAX_INLINE_STEP_NAMES}, or all of them more than {@link MAX_INLINE_NAMES}. */
function nameLimits(ir: WorkflowIR): Limit[] {
  const limits: Limit[] = []
  let total = 0
  for (const node of ir.nodes) {
    const count = inlineStepNames(node).length
    total += count
    if (count > MAX_INLINE_STEP_NAMES) {
      limits.push({
        node,
        path: `nodes.${node.id}.data.code`,
        message: `Inline step "${node.name}" declares ${count} names at its top level, more than the ${MAX_INLINE_STEP_NAMES} an inline step may. Turn off “Run inline” to make it a step of its own, whose names stay its own.`,
      })
    }
  }
  if (limits.length === 0 && total > MAX_INLINE_NAMES) {
    limits.push({
      message: `This workflow's inline steps declare ${total} names at their top level, more than the ${MAX_INLINE_NAMES} a workflow may. Turn off “Run inline” on the largest, to make them steps of their own.`,
    })
  }
  return limits
}

/** {@link generationLimits} as validation problems, for save, Check and deploy. */
export function generationLimitProblems(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'> & { kind?: string },
): ValidationError[] {
  return generationLimits(ir as WorkflowIR).map(({ node, path, message }) =>
    node
      ? { path: path ?? `nodes.${node.id}`, nodeId: node.id, message }
      : { path: path ?? '', message },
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
