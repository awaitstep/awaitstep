import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { computeVarNames } from './context.js'
import { containerArms, upstreamScopeOf } from './dag.js'
import { blockBindingsOf } from './block-bindings.js'
import { inlineStepNames } from './inline-declarations.js'
import { boundVarNames, exportPlan } from './graph/export-plan.js'

/** The graph whose names are asked for. Without its edges and entry it cannot be read in order. */
export interface InputNamesGraph {
  nodes: WorkflowNode[]
  edges?: WorkflowIR['edges']
  entryNodeId?: string
  kind?: string
}

/**
 * The names a field's `{{inputs.name}}` may read at each node: exactly what the generated code has
 * there. That is the variable of each earlier node that holds a value (`boundVarNames`: a step with
 * no `return` holds none), every name an earlier inline step declares, and what the node's
 * containers bind (`item`, `index`, `error`). `inputs` itself is never one: a module's own
 * parameter has that name.
 *
 * For a graph that cannot be read in order (no entry, a cycle, two nodes with one id), every other
 * node's names: nothing is refused that might be there.
 *
 * Nothing is worked out until a node is asked about, and then that node's names only: most graphs
 * have no `{{inputs.name}}` at all, and one with many declared names is costly to list per node.
 */
export function inputNamesOf(ir: InputNamesGraph): (nodeId: string) => ReadonlySet<string> {
  let namesAt: ((nodeId: string) => ReadonlySet<string>) | undefined
  const known = new Map<string, ReadonlySet<string>>()
  return (nodeId) => {
    let found = known.get(nodeId)
    if (!found) known.set(nodeId, (found = (namesAt ??= readInOrder(ir))(nodeId)))
    return found
  }
}

function readInOrder(ir: InputNamesGraph): (nodeId: string) => ReadonlySet<string> {
  const names = computeVarNames(ir.nodes)
  const without = (found: Iterable<string>): ReadonlySet<string> => {
    const set = new Set(found)
    set.delete('inputs')
    return set
  }
  // Two nodes with one id are no graph to walk: the walk below would not end on some of them.
  const distinct = new Set(ir.nodes.map((node) => node.id)).size === ir.nodes.length
  if (ir.edges && ir.entryNodeId && distinct) {
    try {
      const graph = ir as WorkflowIR
      // A function's returned nodes are declared at the top of its body: the emitter's own rule.
      const plan = ir.kind === 'script' ? exportPlan(graph) : undefined
      const upstream = upstreamScopeOf(graph, boundVarNames(graph, names), (node) =>
        plan ? plan.has(node.id) : false,
      )
      const bindings = blockBindingsOf(graph, containerArms(graph))
      return (nodeId) => without([...upstream(nodeId), ...Object.keys(bindings(nodeId))])
    } catch {
      // A cycle or a malformed graph: fall through to the widest reading.
    }
  }
  return (nodeId) =>
    without(
      ir.nodes
        .filter((other) => other.id !== nodeId)
        .flatMap((other) => [names.get(other.id)!, ...inlineStepNames(other)]),
    )
}
