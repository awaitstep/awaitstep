import type { NameStyle, ScopeGap, ScopedNames, WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { computeVarNames } from './context.js'
import { blockChain, containerArms } from './dag.js'
import { blockBindingsOf } from './block-bindings.js'
import { inlineStepNames } from './inline-declarations.js'
import { boundVarNames } from './graph/export-plan.js'
import { pathScopeOf } from './path-scope.js'

/** The graph whose names are asked for. Without its edges and entry it cannot be read in order. */
export interface InputNamesGraph {
  nodes: WorkflowNode[]
  edges?: WorkflowIR['edges']
  entryNodeId?: string
  kind?: string
  nameStyle?: NameStyle | undefined
}

/** The names one node may read: asked one name at a time, and why one is not among them. */
export type InputNames = ScopedNames

/** What the generated code has in scope at each node of a graph. */
export interface GraphScope {
  /**
   * Whether the graph could be read in order. One that cannot (no entry, a cycle, two nodes with
   * one id) has no scopes to tell apart: `at` then holds every other node's names, so nothing is
   * refused that might be there, and `varOf` knows no node.
   */
  readonly exact: boolean
  /** The names in scope where a node runs, on every path to it. */
  at(nodeId: string): InputNames
  /** The name a node's value is read by: none for a node that holds no value. */
  varOf(nodeId: string): string | undefined
  /** Whether the entry reaches the node; a graph read in no order says yes. */
  reached(nodeId: string): boolean
  /**
   * Whether `other` runs after `nodeId` on its way on: along the edges, as the container around
   * it, or after that container ends. A node on another path runs after it on none.
   */
  later(nodeId: string, other: string): boolean
}

/**
 * The names in scope where each node's code is written, as the generator has them: a field's
 * `{{inputs.name}}` and `{{step.field}}` are written into the body as that bare name, so a name
 * must be declared there for the code to run. In scope is the variable of each earlier node that
 * holds a value (`boundVarNames`: a step with no `return` holds none), every name an earlier
 * inline step declares, and what the node's containers bind (`item`, `index`, `error`), each as far
 * as its block reaches: a name declared inside a branch arm or a loop body ends with it. `inputs`
 * itself is never one: a module's own parameter has that name.
 *
 * The nodes after a branch's or a wait's merge run at the end of every arm, so there a name is in
 * scope only when every path into the node has it (`pathScopeOf`); `gap` names where a path
 * without it arrives from. Nothing is declared on a node's behalf. A function's returned values,
 * declared at the top of its body so it can return them, are held to where they are set as well.
 *
 * Nothing is worked out until a node is asked about, and then that node's names only: most graphs
 * read few names, and one with many declared names is costly to list per node.
 */
export function graphScopeOf(ir: InputNamesGraph): GraphScope {
  let read: GraphScope | undefined
  const scope = () => (read ??= readInOrder(ir))
  const known = new Map<string, InputNames>()
  return {
    get exact() {
      return scope().exact
    },
    at(nodeId) {
      let found = known.get(nodeId)
      if (!found) known.set(nodeId, (found = scope().at(nodeId)))
      return found
    },
    varOf: (nodeId) => scope().varOf(nodeId),
    reached: (nodeId) => scope().reached(nodeId),
    later: (nodeId, other) => scope().later(nodeId, other),
  }
}

/** The names a field's `{{inputs.name}}` may read at each node: `graphScopeOf`, per node. */
export function inputNamesOf(ir: InputNamesGraph): (nodeId: string) => InputNames {
  const scope = graphScopeOf(ir)
  return (nodeId) => scope.at(nodeId)
}

function readInOrder(ir: InputNamesGraph): GraphScope {
  const names = computeVarNames(ir)
  // Two nodes with one id are no graph to walk: the walk below would not end on some of them.
  const distinct = new Set(ir.nodes.map((node) => node.id)).size === ir.nodes.length
  if (ir.edges && ir.entryNodeId && distinct) {
    try {
      const graph = ir as WorkflowIR
      const bound = boundVarNames(graph, names)
      const paths = pathScopeOf(graph, bound)
      const arms = containerArms(graph)
      const bindings = blockBindingsOf(graph, arms)
      const nameOf = new Map(ir.nodes.map((node) => [node.id, node.name]))
      const next = new Map<string, string[]>()
      for (const edge of graph.edges) {
        const targets = next.get(edge.source)
        if (targets) targets.push(edge.target)
        else next.set(edge.source, [edge.target])
      }
      // What runs after each node, walked once per node asked about: a field can refuse many
      // reads, and each asks whether the node read runs later.
      const descendants = new Map<string, Set<string>>()
      const reaches = (from: string, to: string) => {
        let after = descendants.get(from)
        if (!after) {
          after = new Set()
          const queue = [from]
          while (queue.length > 0) {
            for (const target of next.get(queue.pop()!) ?? []) {
              if (after.has(target)) continue
              after.add(target)
              queue.push(target)
            }
          }
          descendants.set(from, after)
        }
        return after.has(to)
      }
      const laterThan = new Map<string, boolean>()
      const runsLater = (nodeId: string, other: string): boolean => {
        if (reaches(nodeId, other)) return true
        // A container's value is set once it ends, and what follows it runs after its arms;
        // a node inside it (on another arm) does not.
        for (const block of blockChain(arms, nodeId)) {
          if (block.owner === other) return true
          const inside = blockChain(arms, other).some((outer) => outer.owner === block.owner)
          if (!inside && reaches(block.owner, other)) return true
        }
        return false
      }

      return {
        exact: true,
        varOf(nodeId) {
          const name = names.get(nodeId)
          return name !== undefined && bound.get(nodeId)?.includes(name) ? name : undefined
        },
        reached: (nodeId) => paths.reached(nodeId),
        later(nodeId, other) {
          const key = `${nodeId}\0${other}`
          let found = laterThan.get(key)
          if (found === undefined) laterThan.set(key, (found = runsLater(nodeId, other)))
          return found
        },
        at(nodeId) {
          const contained = bindings(nodeId)
          const verdict = (name: string) =>
            name === 'inputs'
              ? false
              : Object.hasOwn(contained, name)
                ? true
                : paths.verdict(nodeId, name)
          return {
            has: (name) => verdict(name) === true,
            gap(name): ScopeGap | undefined {
              const found = verdict(name)
              if (typeof found !== 'object') return undefined
              return { kind: 'some-paths', path: nameOf.get(found.without) ?? found.without }
            },
          }
        },
      }
    } catch {
      // A cycle or a malformed graph: fall through to the widest reading.
    }
  }
  return {
    exact: false,
    varOf: () => undefined,
    reached: () => true,
    later: () => false,
    at(nodeId) {
      const everyone = new Set(
        ir.nodes
          .filter((other) => other.id !== nodeId)
          .flatMap((other) => [names.get(other.id)!, ...inlineStepNames(other)]),
      )
      everyone.delete('inputs')
      return everyone
    },
  }
}
