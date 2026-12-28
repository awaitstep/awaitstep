import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import {
  GenerateInputError,
  LOOP_COUNTER_VAR,
  blockBindingsOf,
  computeVarNames,
  containerArms,
  exportKeyFor,
  sanitizeIdentifier,
  upstreamVarNamesOf,
} from '@awaitstep/codegen'
import {
  boundVarNames,
  exportPlan,
  inlineStepNames,
  reassignableInlineNames,
} from '@awaitstep/codegen'

export interface StepScope {
  /** The node's variable name in generated code: how later steps and the response name it. */
  varName: string
  /**
   * The names this body can read from earlier steps, in run order: as
   * `inputs.<name>` in a step module, bare in an inline step. An earlier
   * inline step contributes every name it declares at its top level.
   */
  upstream: string[]
  /**
   * What the containers around the step bind for it: the `inputs` keys
   * (`item`, `index`, `error`) for a step module, the names in scope for an
   * inline step.
   */
  bindings: string[]
  /** `cycle`: the graph loops back, so nothing about scope can be said; `error`: the scope could not be read. */
  status: 'ok' | 'cycle' | 'error'
  /** True when a function returns this node's value (the switch is on and the body returns something). */
  returned: boolean
  /** The response key the value comes back under — or would, were it returned. */
  exportKey: string
}

/**
 * What a step body has in scope, read from the graph the way codegen does:
 * the same block model for what is bound, and the same export plan for what
 * a function returns. Never throws: a cycle reads as `status: 'cycle'`, any
 * other failure as `status: 'error'`, and the panel still renders.
 */
export function stepScope(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'>,
  nodeId: string,
  kind: 'workflow' | 'script',
): StepScope {
  const graph = ir as WorkflowIR
  const names = computeVarNames(ir)
  const node = ir.nodes.find((n) => n.id === nodeId)
  const varName = names.get(nodeId) || sanitizeIdentifier(nodeId)
  const fallback = node ? exportKeyFor(node, varName) : varName
  const failed = (status: 'cycle' | 'error'): StepScope => ({
    varName,
    upstream: [],
    bindings: [],
    status,
    returned: false,
    exportKey: fallback,
  })
  try {
    const plan = kind === 'script' ? exportPlan(graph) : new Map()
    const planned = plan.get(nodeId)
    const arms = containerArms(graph)
    // Only what codegen binds is worth naming: a branch or a step without a
    // `return` binds nothing a body could read.
    const upstream = upstreamVarNamesOf(
      graph,
      boundVarNames(graph, names),
      (n) => plan.has(n.id),
      nodeId,
    )
    const bindings = blockBindingsOf(graph, arms)(nodeId)
    const inline = node?.type === 'step' && node.data.inline === true
    return {
      varName,
      upstream,
      // Inline code reads the lexical names; the loop counter is only
      // declared when something needs it, so it is not promised there.
      bindings: inline
        ? Object.values(bindings).filter((name) => name !== LOOP_COUNTER_VAR)
        : Object.keys(bindings),
      status: 'ok',
      returned: planned !== undefined,
      exportKey: planned?.key ?? fallback,
    }
  } catch (error) {
    // topologicalSort refuses a cycle with a GenerateInputError; anything
    // else is a defect, reported as such rather than as a cycle.
    return failed(error instanceof GenerateInputError ? 'cycle' : 'error')
  }
}

/**
 * The most names the editor is handed. Every one is a line of declarations
 * that everyone who opens the workflow loads, and one step's code can declare
 * tens of thousands; no workflow written by hand comes near this.
 */
export const MAX_INLINE_SCOPE_NAMES = 2000

/** Nodes whose fields are code read bare: a branch's, while's or Exit's condition, a loop's collection. */
const BARE_CODE_TYPES: ReadonlySet<string> = new Set(['branch', 'loop', 'break'])

/**
 * The names code on the graph reads bare that are no node's own variable:
 * what an inline step declares, which the bodies after it read, and what the
 * containers around a node bind for it (a loop's item, a catch arm's `err`),
 * for inline code and for the conditions and loop collections written beside
 * it. The editor declares them: code the generator accepts must not be
 * underlined as an unknown name, because an error on a file holds its save
 * back. Where each name is in scope is the save's check (`outOfScopeNameProblems`);
 * the editor's declarations are one set for the whole graph. `draftOf` is a
 * step's unsaved code in Code, read beside what the graph holds: a name typed
 * into one file is in scope for the next before either is saved. Empty when
 * nothing on the graph reads code bare, or it cannot be read (a cycle), and
 * never more than {@link MAX_INLINE_SCOPE_NAMES}.
 */
export function bareScopeNames(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'>,
  draftOf: (nodeId: string) => string | undefined = () => undefined,
): string[] {
  const inline = ir.nodes.filter((node) => node.type === 'step' && node.data.inline === true)
  const readers = ir.nodes.filter(
    (node) => BARE_CODE_TYPES.has(node.type) || (node.type === 'step' && node.data.inline === true),
  )
  if (readers.length === 0) return []
  try {
    const graph = ir as WorkflowIR
    const bindingsOf = blockBindingsOf(graph, containerArms(graph))
    const names = new Set<string>()
    // What the containers bind first: a step's declarations can run into the
    // thousands, and must not crowd the loop's item out of the list.
    for (const node of readers) {
      // The loop counter is only declared when something needs it, so it is
      // not promised to inline code (see `stepScope`).
      for (const name of Object.values(bindingsOf(node.id))) {
        if (name !== LOOP_COUNTER_VAR) names.add(name)
      }
    }
    for (const node of inline) {
      for (const name of inlineStepNames(node)) names.add(name)
      const draft = draftOf(node.id)
      if (draft !== undefined) {
        for (const name of inlineStepNames({ ...node, data: { ...node.data, code: draft } })) {
          names.add(name)
        }
      }
      if (names.size >= MAX_INLINE_SCOPE_NAMES) break
    }
    return [...names].slice(0, MAX_INLINE_SCOPE_NAMES)
  } catch {
    return []
  }
}

/**
 * The names inline steps declare with `let` or `var` (saved code and Code's
 * unsaved text): a later step may set them, so the editor must not call
 * them constant.
 */
export function reassignableScopeNames(
  nodes: readonly WorkflowNode[],
  draftOf: (nodeId: string) => string | undefined = () => undefined,
): string[] {
  const names = new Set<string>()
  for (const node of nodes) {
    if (node.type !== 'step' || node.data.inline !== true) continue
    for (const name of reassignableInlineNames(node)) names.add(name)
    const draft = draftOf(node.id)
    if (draft !== undefined) {
      for (const name of reassignableInlineNames({
        ...node,
        data: { ...node.data, code: draft },
      })) {
        names.add(name)
      }
    }
  }
  return [...names]
}
