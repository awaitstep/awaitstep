import type { WorkflowIR } from '@awaitstep/ir'
import {
  MAX_MERGE_SCOPE_PASSES,
  MAX_MERGE_SCOPE_WORK,
  blockChain,
  containerArms,
  scopeIndex,
  ScopeBudgetSpent,
  type ScopeBudget,
  type ArmBlock,
  type NodeBindings,
  type ScopeIndex,
} from './dag.js'

/**
 * Whether a name is in scope at a node on every path to it: `true`; on no path: `false`; on some
 * paths only: the node a path without it arrives at the merge from.
 */
export type PathVerdict = boolean | { without: string }

/** What the generated code has in scope at a node, path by path. */
export interface PathScope {
  /** Whether the entry reaches the node: a node it does not reach has no scope to read. */
  reached(nodeId: string): boolean
  verdict(nodeId: string, name: string): PathVerdict
}

interface Merge {
  id: string
  /** The node each arm arrives from, in edge order. */
  sources: string[]
  /** The merge and every node after it: written once in every arm, so common to all of them. */
  after: Set<string>
}

interface Reading {
  scope: ScopeIndex
  blocks: Map<string, ArmBlock>
  /** The merges by the arm block they sit in, in this reading. */
  mergeAt: Map<string, string>
}

const blockKey = (block: ArmBlock) => `${block.owner}\0${block.arm}`

/**
 * The scope a node's field is written into, read the way the generator writes it: a merge inside
 * a container's arms (a branch's or a wait's join) is written once in every arm, so the nodes after
 * it exist once per path, and a name is in scope there only if every path has it.
 *
 * Paths are tried one reading at a time, each reading taking one arm into every merge (the graph
 * with the other arms' edges into it cut). The first takes every merge's first arm. When the name
 * is found, and the node that binds it sits in a merge's arm, that merge is switched to an arm not
 * tried yet; a merge whose every arm binds it has it on every path. So only the merges that give
 * the name are tried arm by arm, and a reading is shared by every question that reaches it.
 *
 * Readings stop at the merge-scope budget (`MAX_MERGE_SCOPE_PASSES` readings, and
 * `MAX_MERGE_SCOPE_WORK` entries indexed by all of them together, charged before a block is
 * indexed): past it, a name found on the paths read is taken as in scope. The first reading, every
 * merge on its first arm, is always read in full: it is the graph as written, once. Values a function returns are read
 * where they are set, as every other node's: a field is held to where its value exists.
 */
export function pathScopeOf(ir: WorkflowIR, names: NodeBindings): PathScope {
  const notHoisted = () => false
  const blocks = containerArms(ir)
  const incoming = new Map<string, string[]>()
  const outgoing = new Map<string, string[]>()
  for (const edge of ir.edges) {
    const sources = incoming.get(edge.target)
    if (!sources) incoming.set(edge.target, [edge.source])
    else if (!sources.includes(edge.source)) sources.push(edge.source)
    const targets = outgoing.get(edge.source)
    if (targets) targets.push(edge.target)
    else outgoing.set(edge.source, [edge.target])
  }
  const merges: Merge[] = []
  for (const [id, sources] of incoming) {
    // A join at the top level (a plain fan-in) is written once: only one inside arms is repeated.
    if (sources.length < 2 || !blocks.has(id)) continue
    const after = new Set([id])
    const queue = [id]
    while (queue.length > 0) {
      for (const next of outgoing.get(queue.pop()!) ?? []) {
        if (after.has(next)) continue
        after.add(next)
        queue.push(next)
      }
    }
    merges.push({ id, sources, after })
  }

  const readings = new Map<string, Reading | null>()
  // What the readings after the first have indexed, together: each indexes a block when a
  // question first reaches it, so the budget is charged there and not when a reading is made.
  let work = 0
  const budget: ScopeBudget = {
    charge(entries) {
      if (work + entries > MAX_MERGE_SCOPE_WORK) return false
      work += entries
      return true
    },
  }
  const readingOf = (choice: readonly number[]): Reading | null => {
    const key = choice.join(',')
    const known = readings.get(key)
    if (known !== undefined) return known
    const first = readings.size === 0
    // The first reading is always made; the rest are what the budget allows.
    if (!first && (readings.size >= MAX_MERGE_SCOPE_PASSES || !budget.charge(ir.nodes.length))) {
      readings.set(key, null)
      return null
    }
    const chosen = new Map(merges.map((merge, at) => [merge.id, merge.sources[choice[at]!]!]))
    const variant: WorkflowIR = {
      ...ir,
      edges: ir.edges.filter((edge) => {
        const source = chosen.get(edge.target)
        return source === undefined || edge.source === source
      }),
    }
    const variantBlocks = containerArms(variant)
    const mergeAt = new Map<string, string>()
    for (const merge of merges) {
      const block = variantBlocks.get(merge.id)
      if (block) mergeAt.set(blockKey(block), merge.id)
    }
    const reading = {
      scope: scopeIndex(variant, names, notHoisted, first ? undefined : budget),
      blocks: variantBlocks,
      mergeAt,
    }
    readings.set(key, reading)
    return reading
  }
  const start = merges.map(() => 0)
  const at = new Map(merges.map((merge, index) => [merge.id, index]))

  /** The merge whose arm holds the binder, innermost first; none when it is common to every path. */
  const mergeHolding = (reading: Reading, binder: string): number | undefined => {
    for (const block of blockChain(reading.blocks, binder)) {
      const merge = reading.mergeAt.get(blockKey(block))
      if (merge === undefined) continue
      const index = at.get(merge)!
      if (!merges[index]!.after.has(binder)) return index
    }
    return undefined
  }

  /** A path the name is found on, when the first reading has none: one merge switched at a time. */
  const foundElsewhere = (nodeId: string, name: string): string | undefined => {
    for (const [index, merge] of merges.entries()) {
      if (!merge.after.has(nodeId)) continue
      for (let arm = 1; arm < merge.sources.length; arm++) {
        const choice = [...start]
        choice[index] = arm
        const reading = readingOf(choice)
        if (reading?.scope.binderOf(nodeId, name) !== undefined) return merge.sources[0]
      }
    }
    return undefined
  }

  const judge = (nodeId: string, name: string): PathVerdict => {
    const choice = [...start]
    const giving = merges.map(() => new Set<number>())
    let switched: number | undefined
    for (;;) {
      const reading = readingOf(choice)
      // Past the budget the paths read so far answer.
      if (!reading) return true
      const binder = reading.scope.binderOf(nodeId, name)
      if (binder === undefined) {
        if (switched !== undefined) {
          return { without: merges[switched]!.sources[choice[switched]!]! }
        }
        const without = foundElsewhere(nodeId, name)
        return without === undefined ? false : { without }
      }
      const index = mergeHolding(reading, binder)
      if (index === undefined) return true
      const merge = merges[index]!
      giving[index]!.add(choice[index]!)
      const next = merge.sources.findIndex((_, arm) => !giving[index]!.has(arm))
      if (next === -1) return true
      choice[index] = next
      switched = index
    }
  }

  // Past the budget the paths read so far answer.
  const judgeWithin = (nodeId: string, name: string): PathVerdict => {
    try {
      return judge(nodeId, name)
    } catch (error) {
      if (error instanceof ScopeBudgetSpent) return true
      throw error
    }
  }

  const base = readingOf(start)!
  const verdicts = new Map<string, Map<string, PathVerdict>>()
  return {
    reached: (nodeId) => base.scope.has(nodeId),
    verdict(nodeId, name) {
      let byName = verdicts.get(nodeId)
      if (!byName) verdicts.set(nodeId, (byName = new Map()))
      let found = byName.get(name)
      if (found === undefined) byName.set(name, (found = judgeWithin(nodeId, name)))
      return found
    },
  }
}
