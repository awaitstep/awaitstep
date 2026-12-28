import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import {
  blockChain,
  computeVarNames,
  containerArms,
  isExportedNode,
  isValidExportKey,
  sanitizeIdentifier,
  stepReturnsValue,
  topologicalSort,
  type ArmBlock,
} from './internal.js'
import { inlineStepNames } from '../inline-declarations.js'

/** Kinds that emit no value of their own, whatever their data says. */
const VALUELESS_TYPES = new Set(['branch', 'try_catch', 'sleep', 'sleep_until', 'break'])
/**
 * Whether the generated code binds a value to this node's variable: a step
 * only when its code has a `return`, a loop only when a node anywhere in its
 * body gives a value (the loop's value is a list with one entry per round:
 * the last value a node in the body gave that round, in a branch's arm or a
 * try/catch too, or null), branches and the other flow-only kinds never,
 * every other kind always. An inline step binds nothing the generator
 * knows of. `arms` is `containerArms(ir)`, computed once by the caller when
 * it asks about several nodes.
 */
export function nodeYieldsValue(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'>,
  node: WorkflowNode,
  arms: Map<string, ArmBlock> = containerArms(ir as WorkflowIR),
): boolean {
  // An inline step's body is raw statements: no binding the exporter can see.
  // Every HTTP node binds `flow.http(...)`'s response, durable or not.
  if ((node.data.inline === true && node.type === 'step') || VALUELESS_TYPES.has(node.type)) {
    return false
  }
  if (node.type === 'step') return stepReturnsValue(String(node.data.code ?? ''))
  if (node.type === 'loop') return loopsWithValue(ir, arms).has(node.id)
  return true
}

/**
 * The loops with a node anywhere in their body that gives a value, per graph
 * (its `containerArms`, cached per document). One walk up from each such
 * node: asking every loop to look through every node cost loops × nodes,
 * which a save of a long run of loops paid on every request. A loop in the
 * body gives a value only when something inside it does, and that node is
 * inside the outer loop too, so only the other kinds are walked from.
 */
function loopsWithValue(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'>,
  arms: Map<string, ArmBlock>,
): Set<string> {
  const known = LOOPS_WITH_VALUE.get(arms)
  if (known) return known
  const loops = new Set(ir.nodes.filter((node) => node.type === 'loop').map((node) => node.id))
  const withValue = new Set<string>()
  if (loops.size > 0) {
    for (const node of ir.nodes) {
      if (node.type === 'loop' || !arms.has(node.id) || !nodeYieldsValue(ir, node, arms)) continue
      for (const block of blockChain(arms, node.id)) {
        if (loops.has(block.owner)) withValue.add(block.owner)
      }
    }
  }
  LOOPS_WITH_VALUE.set(arms, withValue)
  return withValue
}

const LOOPS_WITH_VALUE = new WeakMap<Map<string, ArmBlock>, Set<string>>()

/**
 * The names each node binds in the generated body, for a call site to pass
 * on: a node whose variable holds a value binds that variable; an inline
 * step binds every name its code declares at its own top level
 * (`inlineStepNames`), its own variable name only when it declares it.
 * Nodes that bind nothing are left out.
 */
export function boundVarNames(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'>,
  names: Map<string, string>,
): Map<string, string[]> {
  const arms = containerArms(ir as WorkflowIR)
  const bound = new Map<string, string[]>()
  for (const node of ir.nodes) {
    if (node.type === 'step' && node.data.inline === true) {
      const declared = inlineStepNames(node)
      if (declared.length > 0) bound.set(node.id, declared)
      continue
    }
    const name = names.get(node.id)
    if (name && nodeYieldsValue(ir, node, arms)) bound.set(node.id, [name])
  }
  return bound
}

/** A node a function returns, and the key its value comes back under. */
export interface ExportPlanEntry {
  nodeId: string
  varName: string
  key: string
}

/**
 * Which nodes a function returns and under which keys — the rule the export
 * pass applies, computed from the graph alone so the canvas can show the
 * same answer. A node is returned when its variable holds a value
 * (`nodeYieldsValue`) and either its data says `export: true` (or the legacy
 * `EXPORT_` name) or its kind is always returned. Keys: a node's own variable
 * name first, so an `exportAs` on another node never takes it; explicit keys
 * then follow in run order, with `_2`, `_3` on a repeat.
 */
export function exportPlan(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'>,
): Map<string, ExportPlanEntry> {
  const graph = ir as WorkflowIR
  const names = computeVarNames(ir)
  const sorted = topologicalSort(graph)
  const arms = containerArms(graph)
  const returned = sorted.filter((node) => nodeYieldsValue(ir, node, arms) && isExportedNode(node))
  const varNameOf = (node: WorkflowNode) => names.get(node.id) || sanitizeIdentifier(node.id)
  const explicitKey = (node: WorkflowNode): string | undefined => {
    const key = node.data.exportAs
    return typeof key === 'string' && isValidExportKey(key) ? key : undefined
  }
  const plan = new Map<string, ExportPlanEntry>()
  const used = new Set<string>()
  for (const node of returned) {
    if (explicitKey(node) !== undefined) continue
    const varName = varNameOf(node)
    used.add(varName)
    plan.set(node.id, { nodeId: node.id, varName, key: varName })
  }
  for (const node of returned) {
    const base = explicitKey(node)
    if (base === undefined) continue
    let key = base
    for (let n = 2; used.has(key); n++) key = `${base}_${n}`
    used.add(key)
    plan.set(node.id, { nodeId: node.id, varName: varNameOf(node), key })
  }
  return plan
}
