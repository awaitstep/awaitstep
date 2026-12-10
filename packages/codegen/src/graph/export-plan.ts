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
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId'>,
  node: WorkflowNode,
  arms: Map<string, ArmBlock> = containerArms(ir as WorkflowIR),
): boolean {
  // An inline step's body is raw statements: no binding the exporter can see.
  // Every HTTP node binds `flow.http(...)`'s response, durable or not.
  if ((node.data.inline === true && node.type === 'step') || VALUELESS_TYPES.has(node.type)) {
    return false
  }
  if (node.type === 'step') return stepReturnsValue(String(node.data.code ?? ''))
  if (node.type === 'loop') {
    // Remembered per graph: a loop inside a loop is asked about again by every
    // loop around it, which made nested loops cost 2^depth.
    let known = LOOP_YIELDS.get(arms)
    if (!known) LOOP_YIELDS.set(arms, (known = new Map()))
    const cached = known.get(node.id)
    if (cached !== undefined) return cached
    const yields = ir.nodes.some(
      (candidate) =>
        candidate.id !== node.id &&
        blockChain(arms, candidate.id).some((block) => block.owner === node.id) &&
        nodeYieldsValue(ir, candidate, arms),
    )
    known.set(node.id, yields)
    return yields
  }
  return true
}

/** Each loop's answer, per graph (its `containerArms`, cached per document). */
const LOOP_YIELDS = new WeakMap<Map<string, ArmBlock>, Map<string, boolean>>()

/**
 * The names each node binds in the generated body, for a call site to pass
 * on: a node whose variable holds a value binds that variable; an inline
 * step binds every name its code declares at its own top level
 * (`inlineStepNames`), its own variable name only when it declares it.
 * Nodes that bind nothing are left out.
 */
export function boundVarNames(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId'>,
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
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId'>,
): Map<string, ExportPlanEntry> {
  const graph = ir as WorkflowIR
  const names = computeVarNames(ir.nodes)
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
