import { isBuiltinNodeType, type WorkflowNode } from '@awaitstep/ir'
import { maskStepLabels } from '../naming.js'
import type { ExportPlanEntry } from './export-plan.js'

/**
 * Containers whose awaited value is the node's output (the `allSettled` list, the loop's round
 * values): their binding is kept, read or not, so the code a person reads shows it.
 */
const RESULT_CONTAINERS: ReadonlySet<string> = new Set(['parallel', 'loop'])

/** What {@link functionBindings} made of a Function's body. */
export interface FunctionBindings {
  body: string
  /** Variable name → the key it is returned under, for the nodes the plan returns. */
  exportKeys: Map<string, string>
  /** Returned names declared inside a block: declared once with `let` at the top instead. */
  hoisted: string[]
}

/**
 * Settles each node's `const` in a Function's body, in `nodes` order:
 *   - returned (in `plan`) and declared in a block: becomes `X =`, hoisted to one `let`;
 *   - returned at the top level: kept;
 *   - not returned, read nowhere else, and a built-in node that is no result container: an
 *     `await` call keeps only its `await`, so the result is not bound for nothing;
 *   - anything else is kept.
 * A node whose `const` was not written at the start of a line is left out. A reference is the
 * bare name: not inside a step label, not the `$name` import at a module call.
 *
 * `body` is held code (`holdText`).
 *
 * One pass over the body for each kind of work, whatever the node count: the body can be large
 * and nodes many, and nodes × body was work a crafted Function could ask of every Check.
 */
export function functionBindings(
  body: string,
  nodes: readonly WorkflowNode[],
  varName: (nodeId: string) => string,
  plan: ReadonlyMap<string, ExportPlanEntry>,
): FunctionBindings {
  // The first line-start declaration of each name. A line of a person's text is none: it is held.
  const nested = new Map<string, boolean>()
  for (const match of body.matchAll(DECLARATION_RE)) {
    if (!nested.has(match[2]!)) nested.set(match[2]!, match[1]!.length > 0)
  }
  // How often each name is read as itself: a whole word, not after `$` or a quote, not before one.
  const masked = maskStepLabels(body)
  const uses = new Map<string, number>()
  for (const match of masked.matchAll(/\w+/g)) {
    const before = masked[match.index - 1]
    const after = masked[match.index + match[0].length]
    if (before === '$' || before === '"' || before === "'" || after === '"' || after === "'")
      continue
    uses.set(match[0], (uses.get(match[0]) ?? 0) + 1)
  }

  const exportKeys = new Map<string, string>()
  const hoisted: string[] = []
  const unbound = new Set<string>()
  for (const node of nodes) {
    const name = varName(node.id)
    if (!nested.has(name)) continue
    const planned = plan.get(node.id)
    if (planned) {
      exportKeys.set(name, planned.key)
      if (nested.get(name)) hoisted.push(name)
    } else if (
      (uses.get(name) ?? 0) <= 1 &&
      !RESULT_CONTAINERS.has(node.type) &&
      // A template node that returns a value keeps its binding, read or not.
      isBuiltinNodeType(node.type)
    ) {
      unbound.add(name)
    }
  }
  if (hoisted.length === 0 && unbound.size === 0) return { body, exportKeys, hoisted }

  const hoistedSet = new Set(hoisted)
  // `const X =` becomes `X =` for a hoisted name; `const X = await` keeps only `await` for an
  // unbound one. Only an `await` right-hand side is cut: what else starts it (an object literal)
  // would not stand as a statement.
  const settled = body.replace(
    DECLARATION_RE,
    (whole, indentation: string, name: string, after: string, wait: string | undefined) => {
      if (hoistedSet.has(name)) return `${indentation}${name} =${after}${wait ?? ''}`
      if (wait && unbound.has(name)) return `${indentation}${wait}`
      return whole
    },
  )
  return { body: settled, exportKeys, hoisted }
}

const DECLARATION_RE = /^([ \t]*)const (\w+)\s*=(\s*)(await\b)?/gm
