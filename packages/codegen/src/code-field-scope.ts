import type { ValidationError, WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { blockBindingsOf } from './block-bindings.js'
import { bareNamesRead } from './code-field-names.js'
import { defaultFunctionHeader, maskNonCode, matchingBracket } from './code-text.js'
import { computeVarNames } from './context.js'
import { containerArms } from './dag.js'
import { boundVarNames, exportPlan } from './graph/export-plan.js'
import { extractImports, importBindings } from './imports.js'
import { graphScopeOf } from './input-names.js'
import { moduleInputReads } from './module-inputs.js'
import { pathScopeOf } from './path-scope.js'
import { RESERVED_VAR_NAMES } from './sanitize.js'

/**
 * The most problems listed: a save's answer lists at most this many
 * (`MAX_GENERATED_CODE_PROBLEMS`), and fixing the first usually changes the rest.
 */
const MOST_PROBLEMS = 200
/** The most names one field is refused for: it is fixed a few at a time. */
const MOST_PER_FIELD = 20

/** A field of a node that generated code writes as an expression, as it is. */
interface CodeField {
  path: string
  /** How the message names the field: `its condition`, `its "declined" condition`. */
  label: string
  text: string
}

/**
 * Globals a Worker has beside the ones a node's name is kept off
 * (`RESERVED_VAR_NAMES`), and the names generated code may bind around a node.
 */
const ALSO_DEFINED: ReadonlySet<string> = new Set([
  'WebAssembly',
  'ByteLengthQueuingStrategy',
  'CountQueuingStrategy',
  'ReadableStreamDefaultReader',
  'ReadableByteStreamController',
  'WritableStreamDefaultWriter',
  'Temporal',
  'platform',
])

/**
 * Every name a branch, while or Exit condition or a loop's collection reads
 * that generated code doesn't have where the node runs, and every
 * `inputs.<name>` a step module reads that its node isn't given: each would
 * fail when the run reaches it ("x is not defined", or a value that is never
 * there). Names a Worker or the generated code define, an inline step's
 * imports, and a name set on only some paths into the node are let through.
 */
export function outOfScopeNameProblems(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'> & { kind?: string },
): ValidationError[] {
  const fields = new Map<WorkflowNode, CodeField[]>()
  for (const node of ir.nodes) {
    const found = codeFieldsOf(node)
    if (found.length > 0) fields.set(node, found)
  }
  const modules = ir.nodes.filter(
    (node) => node.type === 'step' && node.data.inline !== true && String(node.data.code ?? ''),
  )
  if (fields.size === 0 && modules.length === 0) return []
  if (!ir.entryNodeId || new Set(ir.nodes.map((n) => n.id)).size !== ir.nodes.length) return []
  const graph = ir as WorkflowIR
  let problems: ValidationError[]
  try {
    problems = bareNameProblems(graph, fields)
    if (problems.length < MOST_PROBLEMS) problems.push(...moduleInputProblems(graph, modules))
  } catch {
    // A cycle or a malformed graph is reported by validation; it has no scope to read.
    return []
  }
  return problems
}

function bareNameProblems(
  ir: WorkflowIR,
  fields: Map<WorkflowNode, CodeField[]>,
): ValidationError[] {
  if (fields.size === 0) return []
  const names = computeVarNames(ir)
  const bound = boundVarNames(ir, names)
  const paths = pathScopeOf(ir, bound)
  const bindingsOf = blockBindingsOf(ir, containerArms(ir))
  const known = new Set([...bound.values()].flat())
  const nodeNames = new Set(names.values())
  // Inline imports are hoisted to the module's top, a `var` to the top of the run, and a
  // Function's returned values are declared there: each is in scope everywhere.
  const everywhere = new Set([...inlineImports(ir), ...inlineVars(ir), ...returnedValues(ir)])
  const problems: ValidationError[] = []
  for (const [node, nodeFields] of fields) {
    if (!paths.reached(node.id)) continue
    const blockNames = new Set(Object.values(bindingsOf(node.id)))
    for (const field of nodeFields) {
      const seen = new Set<string>()
      let inField = 0
      for (const { name } of bareNamesRead(field.text)) {
        if (problems.length >= MOST_PROBLEMS) return problems
        if (inField >= MOST_PER_FIELD) break
        if (seen.has(name)) continue
        seen.add(name)
        if (blockNames.has(name)) continue
        const misplaced = NOT_WHERE_CONDITIONS_RUN.has(name)
        if (!misplaced) {
          if (definedEverywhere(name) || everywhere.has(name)) continue
          if (paths.verdict(node.id, name) !== false) continue
        }
        inField += 1
        const holds = known.has(name) ? 'set' : nodeNames.has(name) ? 'empty' : 'none'
        problems.push({
          path: field.path,
          nodeId: node.id,
          message: bareNameMessage(node, field, name, misplaced ? 'none' : holds),
        })
      }
    }
  }
  return problems
}

/**
 * Names generated code binds only where step code runs, or only in a catch
 * path: never where a condition is written outside one (`err` in a catch
 * path is let through by the block's own names).
 */
const NOT_WHERE_CONDITIONS_RUN: ReadonlySet<string> = new Set(['inputs', 'step', 'err'])

const HINTS: Readonly<Record<string, string>> = {
  inputs:
    " A condition reads a value by its node's name: write `fetch_order.total`, not `inputs.fetch_order.total`.",
  err: ' The error is `err` only in a catch path.',
  error: ' In a catch path the error is `err`.',
}

function bareNameMessage(
  node: WorkflowNode,
  field: CodeField,
  name: string,
  holds: 'set' | 'empty' | 'none',
): string {
  const head = `${kindName(node)} "${node.name}" reads \`${name}\` in ${field.label}`
  if (holds === 'set') {
    return `${head}, which isn't in scope there: it is set later, or inside a block this node is outside (a try, a parallel's path, another branch's path).`
  }
  if (holds === 'empty') return `${head}, a node that holds no value (it returns nothing).`
  const hint = Object.hasOwn(HINTS, name) ? HINTS[name] : ''
  return `${head}, which isn't defined where it runs.${hint}`
}

function moduleInputProblems(ir: WorkflowIR, modules: WorkflowNode[]): ValidationError[] {
  if (modules.length === 0) return []
  const scope = graphScopeOf(ir)
  if (!scope.exact) return []
  const returned = returnedValues(ir)
  const problems: ValidationError[] = []
  for (const node of modules) {
    if (!scope.reached(node.id)) continue
    const code = String(node.data.code)
    if (declaresOwnInputs(code)) continue
    // `event.payload.inputs.ref` is some object's `inputs`, not the step's.
    const reads = moduleInputReads(code.replace(MEMBER_INPUTS_RE, '$1INPUTS'))
    if (reads.all) continue
    const at = scope.at(node.id)
    for (const name of reads.names) {
      if (problems.length >= MOST_PROBLEMS) return problems
      if (at.has(name) || at.gap?.(name) !== undefined || returned.has(name)) continue
      problems.push({
        path: `nodes.${node.id}.data.code`,
        nodeId: node.id,
        message: `Step "${node.name}" reads \`inputs.${name}\`, which isn't in scope where it runs: no node before it on its path is named \`${name}\`, or that node is inside a block this step is outside (a try, a parallel's path, another branch's path).`,
      })
    }
  }
  return problems
}

const MEMBER_INPUTS_RE = /(\??\.\s*)inputs\b/g

const OWN_INPUTS_RE = /\b(?:const|let|var)\s+inputs\b|\binputs\s*=>|[(,]\s*inputs\s*[,)=:]/g

/**
 * Whether the module binds a name `inputs` of its own beside its parameter
 * (a helper's `function build(inputs)`): its reads may be of that one.
 */
function declaresOwnInputs(code: string): boolean {
  const masked = maskNonCode(code)
  const header = defaultFunctionHeader(masked)
  const close = header ? matchingBracket(masked, header.paramsOpen, '(', ')') : -1
  for (const match of masked.matchAll(OWN_INPUTS_RE)) {
    const at = match.index!
    if (header && at >= header.paramsOpen && at <= close) continue
    return true
  }
  return false
}

function definedEverywhere(name: string): boolean {
  return (
    RESERVED_VAR_NAMES.has(name) ||
    ALSO_DEFINED.has(name) ||
    // A step module's import (`$fetch_user`) and a started sub-workflow (`order__instance`).
    name.startsWith('$') ||
    name.endsWith('__instance')
  )
}

/** Every name an inline step declares with `var`, at any depth: it is the run's own. */
function inlineVars(ir: WorkflowIR): Set<string> {
  const names = new Set<string>()
  for (const node of ir.nodes) {
    if (node.type !== 'step' || node.data.inline !== true) continue
    const masked = maskNonCode(String(node.data.code ?? ''))
    for (const match of masked.matchAll(VAR_RE)) {
      // The names up to the list's first `=`, `;` or line end, read in a bounded stretch.
      let from = match.index! + match[0].length
      while (from < masked.length && /\s/.test(masked[from]!)) from += 1
      const stretch = masked.slice(from, from + VAR_LIST_REACH)
      const end = stretch.search(/[=;\n]/)
      for (const name of (end === -1 ? stretch : stretch.slice(0, end)).matchAll(NAME_RE)) {
        names.add(name[0])
      }
    }
  }
  return names
}

const VAR_RE = /(?<![\w$.])var(?![\w$])/g
const NAME_RE = /[A-Za-z_$][\w$]*/g
/** How far after a `var` its names are looked for: a list is short, and code may not be. */
const VAR_LIST_REACH = 500

/**
 * The values a Function returns: declared at the top of its body and set
 * where their node runs, so readable (perhaps `undefined`) anywhere after.
 */
function returnedValues(ir: WorkflowIR): Set<string> {
  if ((ir as { kind?: string }).kind !== 'script') return new Set()
  return new Set([...exportPlan(ir).values()].map((entry) => entry.varName))
}

/** The names inline steps import: hoisted to the top of the module, so in scope everywhere. */
function inlineImports(ir: WorkflowIR): Set<string> {
  const names = new Set<string>()
  for (const node of ir.nodes) {
    if (node.type !== 'step' || node.data.inline !== true) continue
    for (const statement of extractImports(String(node.data.code ?? '')).imports) {
      for (const binding of importBindings(statement)) names.add(binding.local)
    }
  }
  return names
}

function kindName(node: WorkflowNode): string {
  if (node.type === 'branch') return 'Branch'
  if (node.type === 'loop') return 'Loop'
  return 'Exit'
}

function codeFieldsOf(node: WorkflowNode): CodeField[] {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  if (node.type === 'branch') {
    const branches = Array.isArray(node.data.branches) ? node.data.branches : []
    return branches.flatMap((branch: { label?: unknown; condition?: unknown }, index: number) => {
      const condition = text(branch?.condition)
      if (!condition) return []
      const label = text(branch?.label)
      return [
        {
          path: `nodes.${node.id}.data.branches.${index}.condition`,
          label: label ? `its "${label}" condition` : 'a condition',
          text: condition,
        },
      ]
    })
  }
  if (node.type === 'loop') {
    const forEach = node.data.loopType === 'forEach'
    const value = text(forEach ? node.data.collection : node.data.condition)
    if (!value) return []
    return [
      {
        path: `nodes.${node.id}.data.${forEach ? 'collection' : 'condition'}`,
        label: forEach ? 'its collection' : 'its condition',
        text: value,
      },
    ]
  }
  if (node.type === 'break') {
    const condition = text(node.data.condition)
    return condition
      ? [{ path: `nodes.${node.id}.data.condition`, label: 'its condition', text: condition }]
      : []
  }
  return []
}
