import type { ValidationError, WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import {
  INLINE_TAKEN_NAMES,
  LOOP_LOCAL_NAMES,
  RESERVED_EXPRESSION_REFS,
  resolveExpressions,
} from '@awaitstep/ir'
import { CATCH_ERROR_VAR, subWorkflowInstanceVar } from './block-bindings.js'
import { bareNamesRead } from './code-field-names.js'
import { computeVarNames } from './context.js'
import { bindersAcrossMerges, blockChain, containerArms } from './dag.js'
import { boundVarNames, exportPlan } from './graph/export-plan.js'
import { GenerateInputError } from './errors.js'
import { extractImports, importBindings } from './imports.js'
import { topLevelDeclarations } from './inline-declarations.js'
import { CORE_RUNTIME_IMPORT } from './runtime.js'

const INLINE_TAKEN = new Set(INLINE_TAKEN_NAMES)

/**
 * At most this many name problems are listed for one graph. Each names one
 * declaration to rename, and a step can declare thousands: the list goes
 * back to the caller of a save, so its size must not follow the document's.
 */
export const MAX_NAME_PROBLEMS = 100

/** The names a join's function and its calls bind (`$$join_<name>`, `$$left_<name>`). */
const JOIN_NAME = /^\$\$(?:join|left)_/

/**
 * Where a workflow's own names would clash with the names its generated code
 * binds:
 * - a loop item named like a node inside that loop whose variable holds a
 *   value (the node's `const` hides the item, and reading the item throws);
 * - a loop item named like a node the loop's own list reads (the item hides
 *   the node while the list is worked out, and reading it throws);
 * - an inline step that declares, at its top level, a name another node
 *   binds in its scope — before it, around it, or after it in the same
 *   block ({@link scopeClashes}). The same name in a sibling arm is fine;
 * - an inline step that declares or imports, at its top level, a name the
 *   generated code binds around it ({@link INLINE_TAKEN_NAMES}, and inside a
 *   loop or a catch block the names that block binds: {@link LOOP_LOCAL_NAMES},
 *   {@link CATCH_ERROR_VAR}). Inline code runs in the graph's own scope, so
 *   the declaration breaks every generated line after it. The same goes for
 *   a module node's import (`$<name>`), a sub-workflow's instance
 *   (`<name>__instance`), and a join's function and its result
 *   (`$$join_…`, `$$left_…`). Importing a runtime name from
 *   `#awaitstep/runtime` under its own name is fine: it merges with the
 *   generated import.
 */
export function generatedNameProblems(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'> & { kind?: string },
): ValidationError[] {
  const problems: ValidationError[] = []
  const varNames = computeVarNames(ir)
  const bound = boundVarNames(ir, varNames)
  const arms = containerArms(ir as WorkflowIR)
  const nodes = new Map(ir.nodes.map((node) => [node.id, node]))

  problems.push(...loopItemClashes(ir, varNames, bound, arms))
  if (problems.length >= MAX_NAME_PROBLEMS) return problems

  for (const problem of scopeClashes(ir, varNames, MAX_NAME_PROBLEMS - problems.length)) {
    problems.push(problem)
  }
  if (problems.length >= MAX_NAME_PROBLEMS) return problems

  // What generated code binds per node beside inline code: a module node's
  // import (`$<name>`), and a sub-workflow's started instance in a workflow.
  const perNode = new Set<string>()
  for (const other of ir.nodes) {
    const name = varNames.get(other.id)
    if (!name) continue
    perNode.add(`$${name}`)
    if (other.type === 'sub_workflow') perNode.add(subWorkflowInstanceVar(name))
  }
  const labels = new Map(ir.edges.map((edge) => [`${edge.source}\0${edge.target}`, edge.label]))
  /** The names the blocks around a node bind beside it. */
  const blockTaken = (nodeId: string): Set<string> => {
    const taken = new Set<string>()
    for (const block of blockChain(arms, nodeId)) {
      const owner = nodes.get(block.owner)
      if (owner?.type === 'loop') for (const name of LOOP_LOCAL_NAMES) taken.add(name)
      if (owner?.type === 'try_catch' && labels.get(`${owner.id}\0${block.arm}`) === 'catch') {
        taken.add(CATCH_ERROR_VAR)
      }
    }
    return taken
  }

  for (const node of ir.nodes) {
    if (node.type !== 'step' || node.data.inline !== true) continue
    const { imports, body } = extractImports(String(node.data.code ?? ''))
    // Each name the step binds, and the module when an import binds it.
    const declared = new Map<string, string | undefined>()
    for (const name of topLevelDeclarations(body)) declared.set(name, undefined)
    for (const statement of imports) {
      for (const binding of importBindings(statement)) {
        const merges =
          binding.specifier === CORE_RUNTIME_IMPORT && binding.imported === binding.local
        if (!merges) declared.set(binding.local, binding.specifier)
      }
    }
    const aroundIt = declared.size > 0 ? blockTaken(node.id) : new Set<string>()
    for (const [name, specifier] of declared) {
      const taken =
        INLINE_TAKEN.has(name) || aroundIt.has(name) || perNode.has(name) || JOIN_NAME.test(name)
      if (!taken) continue
      if (problems.length >= MAX_NAME_PROBLEMS) return problems
      problems.push({
        path: `nodes.${node.id}.data.code`,
        nodeId: node.id,
        message:
          specifier === undefined
            ? `Inline step "${node.name}" declares \`${name}\`, which generated code uses. Rename it.`
            : `Inline step "${node.name}" imports \`${name}\` from "${specifier}", which generated code uses. Rename it with \`as\`.`,
      })
    }
  }
  return problems
}

/**
 * The loops whose item can't be read, or hides what their list reads, each on
 * its loop: what {@link generatedNameProblems} says of loop items, alone, for
 * a loop's own settings.
 */
export function loopItemProblems(ir: Graph): ValidationError[] {
  const varNames = computeVarNames(ir)
  return loopItemClashes(ir, varNames, boundVarNames(ir, varNames), containerArms(ir as WorkflowIR))
}

function loopItemClashes(
  ir: Graph,
  varNames: ReadonlyMap<string, string>,
  bound: ReadonlyMap<string, string[]>,
  arms: ReturnType<typeof containerArms>,
): ValidationError[] {
  const problems: ValidationError[] = []
  const nodes = new Map(ir.nodes.map((node) => [node.id, node]))
  const binders = new Map<string, WorkflowNode>()
  for (const [nodeId, boundNames] of bound) {
    for (const name of boundNames) {
      if (!binders.has(name)) binders.set(name, nodes.get(nodeId)!)
    }
  }

  for (const [nodeId, boundNames] of bound) {
    if (problems.length >= MAX_NAME_PROBLEMS) return problems
    const node = nodes.get(nodeId)!
    for (const block of blockChain(arms, nodeId)) {
      const loop = nodes.get(block.owner)
      if (loop?.type !== 'loop' || loop.data.loopType !== 'forEach') continue
      const itemVar = String(loop.data.itemVar ?? 'item')
      if (!boundNames.includes(itemVar)) continue
      problems.push({
        path: `nodes.${loop.id}.data.itemVar`,
        nodeId: loop.id,
        message: `Loop "${loop.name}" item variable \`${itemVar}\` has the same name as step "${node.name}" inside this loop. Rename one.`,
      })
    }
  }

  for (const loop of ir.nodes) {
    if (loop.type !== 'loop' || loop.data.loopType !== 'forEach') continue
    if (problems.length >= MAX_NAME_PROBLEMS) return problems
    const itemVar = String(loop.data.itemVar ?? 'item')
    const step = binders.get(itemVar)
    if (!step || !listReads(loop, varNames).has(itemVar)) continue
    problems.push({
      path: `nodes.${loop.id}.data.itemVar`,
      nodeId: loop.id,
      message: `Loop "${loop.name}" item variable \`${itemVar}\` has the same name as step "${step.name}", which its collection reads. Rename one.`,
    })
  }
  return problems
}

/** The names a For each loop's list reads from the code around the loop, bare or in a `{{…}}`. */
function listReads(loop: WorkflowNode, varNames: ReadonlyMap<string, string>): Set<string> {
  const list = String(loop.data.collection ?? '')
  const names = new Set(bareNamesRead(list).map((read) => read.name))
  resolveExpressions(list, (ref, input) => {
    // A ref is a node's id or its variable name; `{{inputs.name}}` and the rest are names already.
    const name = input || RESERVED_EXPRESSION_REFS.has(ref) ? ref : (varNames.get(ref) ?? ref)
    names.add(name)
    return name
  })
  return names
}

const isInline = (node: WorkflowNode): boolean => node.type === 'step' && node.data.inline === true

type Graph = Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'>

/**
 * A name an inline step declares that another node already binds where the
 * step runs, or that a later node binds again in the step's scope. Inline code
 * shares the body's scope: in one block both \`const\`s do not parse, and in a
 * nested one the inner name hides the outer for the whole block, so a read
 * before the inline step throws. Reported on the inline step. A graph the
 * sort refuses (a cycle) is reported elsewhere and skipped here. Stops at
 * `most` problems.
 */
function scopeClashes(ir: Graph, names: Map<string, string>, most: number): ValidationError[] {
  const nodes = new Map(ir.nodes.map((node) => [node.id, node]))
  const script = (ir as { kind?: string }).kind === 'script'
  const problems = new Map<string, ValidationError>()
  try {
    const bound = boundVarNames(ir, names)
    // A clash needs one name bound by two nodes, one of them inline: only
    // the nodes binding such a name are looked at.
    const binderCount = new Map<string, number>()
    const inlineNames = new Set<string>()
    for (const [id, declared] of bound) {
      for (const name of declared) {
        binderCount.set(name, (binderCount.get(name) ?? 0) + 1)
        if (isInline(nodes.get(id)!)) inlineNames.add(name)
      }
    }
    const shared = (name: string) => inlineNames.has(name) && binderCount.get(name)! > 1
    // Each node binding such a name, with those names: what is asked of it.
    const candidates = new Map<string, string[]>()
    for (const [id, declared] of bound) {
      const asked = declared.filter(shared)
      if (asked.length > 0) candidates.set(id, asked)
    }
    if (candidates.size === 0 || most <= 0) return []
    const plan = script ? exportPlan(ir) : new Map()
    const binderOf = bindersAcrossMerges(
      ir as WorkflowIR,
      bound,
      (node) => plan.has(node.id),
      candidates,
    )
    for (const [nodeId, asked] of candidates) {
      const node = nodes.get(nodeId)!
      for (const name of asked) {
        for (const binderId of binderOf(nodeId, name)) {
          if (problems.size >= most) return [...problems.values()]
          if (binderId === nodeId) continue
          const earlier = nodes.get(binderId)!
          const [inline, other] = isInline(node) ? [node, earlier] : [earlier, node]
          if (!isInline(inline)) continue
          const key = `${inline.id}\0${name}\0${other.id}`
          if (problems.has(key)) continue
          problems.set(key, {
            path: `nodes.${inline.id}.data.code`,
            nodeId: inline.id,
            message: `Inline step "${inline.name}" declares \`${name}\`, which step "${other.name}" also binds. Rename one.`,
          })
        }
      }
    }
  } catch (error) {
    if (!(error instanceof GenerateInputError)) throw error
  }
  return [...problems.values()]
}
