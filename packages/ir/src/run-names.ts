import { parseExpressionContent } from './expressions/parse.js'
import { RESERVED_EXPRESSION_REFS } from './expressions/refs.js'
import { maskNonCode } from './code-mask.js'
import { isIdentifierName } from './identifiers.js'
import { inlineStepNames } from './inline-declarations.js'
import type { WorkflowNode } from './types.js'
import type { NameStyle } from './types.js'
import { buildVarNameMap } from './var-names.js'

/** The names code written where a node runs can read. */
export interface RunNames {
  /**
   * Whether `code`, a path from `root`, reads something the run has there, though a `{{…}}` may
   * have no way to say it.
   */
  reads(code: string, root: string): boolean
  /**
   * What goes between `{{` and `}}` to read what `code` reads: a name and a path into it, a simple
   * fallback included. Undefined for any other code, and for a name the run doesn't have.
   */
  expressionFor(code: string): string | undefined
}

type Doc = Record<string, unknown>
type Node = Doc & { id: string; data: Doc }
interface Edge {
  source: string
  target: string
  label?: unknown
}

const isObject = (value: unknown): value is Doc =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** `inputs.name` or `inputs["name"]`, however the path goes on. */
const READS_INPUT = /^inputs(?:\??\.(\w+)|\[\s*(["'])(\w+)\2\s*\])/

/** Names the graph's own code has where an HTTP node sits, and no `{{…}}` can read. */
const GENERATED_NAMES = new Set(['flow', '_loop_turns', '_results', '_round', '_loop_exit'])

/**
 * The names at each node of a graph: `event`, `env`, every step's variable, what the loops and
 * catch paths around it bind, and what earlier inline steps declare. Read from the edges alone,
 * so a name may be one the node's own path doesn't have; the expression check says so then.
 *
 * An HTTP node's values sit in the graph's own code (`inGraph`): there a loop's counter and a catch
 * path's error have the names `_loop_i` and `err`, and more of an inline step's names are in scope. A
 * registry or custom node's are in a module of its own, which is given `inputs`.
 *
 * `nodes` and `edges` may be anything a stored document holds.
 */
export function runNamesOf(
  rawNodes: readonly unknown[],
  rawEdges: unknown,
  nameStyle?: NameStyle,
): (nodeId: string, inGraph: boolean) => RunNames {
  const nodes = rawNodes.flatMap((node): Node[] =>
    isObject(node) && typeof node.id === 'string'
      ? [{ ...node, id: node.id, data: isObject(node.data) ? node.data : {} }]
      : [],
  )
  const varNames = buildVarNameMap({
    nodes: nodes.map(({ id, name }) => ({ id, name: typeof name === 'string' ? name : '' })),
    nameStyle,
  })
  const steps = new Set(varNames.values())
  const next = new Map<string, Edge[]>()
  const before = new Map<string, Edge[]>()
  for (const raw of Array.isArray(rawEdges) ? rawEdges : []) {
    if (!isObject(raw) || typeof raw.source !== 'string' || typeof raw.target !== 'string') continue
    const edge: Edge = { source: raw.source, target: raw.target, label: raw.label }
    addTo(next, edge.source, edge)
    addTo(before, edge.target, edge)
  }
  const after = (edges: readonly Edge[]) => {
    const seen = new Set(edges.map((edge) => edge.target))
    // A set visits what is added while it is walked.
    for (const id of seen) for (const edge of next.get(id) ?? []) seen.add(edge.target)
    return seen
  }
  const blocks = nodes.flatMap((node): Block[] => {
    const arm = node.type === 'loop' ? 'body' : node.type === 'try_catch' ? 'catch' : undefined
    if (arm === undefined) return []
    const edges = next.get(node.id) ?? []
    const inside = after(edges.filter((edge) => edge.label === arm))
    for (const id of after(edges.filter((edge) => edge.label !== arm))) inside.delete(id)
    return [{ inside, item: arm === 'body' ? loopItem(node.data) : undefined, arm }]
  })
  // The outermost first, so that an inner one's name wins.
  blocks.sort((a, b) => b.inside.size - a.inside.size)
  /** The inline steps that declare each name, read once for the whole graph. */
  let declarers: Map<string, string[]> | undefined
  const declarersOf = (name: string): readonly string[] => {
    if (!declarers) {
      declarers = new Map()
      for (const node of nodes) {
        for (const declared of inlineStepNames(node as unknown as WorkflowNode)) {
          addTo(declarers, declared, node.id)
        }
      }
    }
    return declarers.get(name) ?? []
  }
  const allBefore = (nodeId: string) => {
    const seen = new Set((before.get(nodeId) ?? []).map((edge) => edge.source))
    for (const id of seen) for (const edge of before.get(id) ?? []) seen.add(edge.source)
    seen.delete(nodeId)
    return seen
  }

  let written: Set<string> | undefined
  const inInlineCode = (name: string) => {
    if (!written) {
      written = new Set()
      for (const node of nodes) for (const found of namesInCode(node)) written.add(found)
    }
    return written.has(name)
  }

  return (nodeId, inGraph) => {
    /** What `inputs` holds from the blocks around the node, to which of a block's values it is. */
    const inputs = new Map<string, 'item' | 'index' | 'error'>()
    /** What the graph's own code calls those values. */
    const inCode = new Map<string, 'item' | 'index' | 'error'>()
    for (const { inside, item, arm } of blocks) {
      if (!inside.has(nodeId)) continue
      if (item !== undefined) for (const names of [inputs, inCode]) names.set(item, 'item')
      const value = arm === 'body' ? 'index' : 'error'
      inputs.set(value, value)
      inCode.set(value === 'index' ? '_loop_i' : 'err', value)
    }
    let earlier: Set<string> | undefined
    const declares = (name: string) =>
      declarersOf(name).some((id) => (earlier ??= allBefore(nodeId)).has(id))
    /** `{{inputs.name}}`, null where a block around the node gives that name to something else. */
    const input = (name: string, value?: 'item' | 'index' | 'error') =>
      inputs.get(name) === value ? `inputs.${name}` : null
    /** How a `{{…}}` names it: null when none can, undefined for a name the run doesn't have. */
    const refOf = (name: string): string | null | undefined => {
      if (!inGraph && inputs.has(name)) return `inputs.${name}`
      const value = inGraph ? inCode.get(name) : undefined
      if (value) return input(value === 'item' ? name : value, value)
      if (name === 'event' || name === 'env') return name
      // Another node's id, and a name like `trigger`, win over a step's variable.
      if (steps.has(name)) {
        const taken = varNames.has(name) && varNames.get(name) !== name
        return taken || RESERVED_EXPRESSION_REFS.has(name) ? input(name) : name
      }
      if (declares(name)) return name === 'inputs' ? null : input(name)
      if (inGraph && (GENERATED_NAMES.has(name) || inInlineCode(name))) return null
      // Never in the graph's own code under that name: the author meant it all the same.
      return inputs.has(name) ? `inputs.${name}` : undefined
    }
    const inputOf = (code: string) => {
      const read = inGraph ? null : READS_INPUT.exec(code)
      return read && { name: read[1] ?? read[3]!, rest: code.slice(read[0].length) }
    }
    return {
      reads(code, root) {
        const read = inputOf(code)
        // `inputs` holds no `env`.
        return read
          ? read.name !== 'env' && refOf(read.name) !== undefined
          : refOf(root) !== undefined
      },
      expressionFor(code) {
        const ast = parseExpressionContent(code)
        // `env` alone is every secret, which its text never held.
        if (!ast || (ast.ref === 'env' && ast.segments.length === 0)) return undefined
        const read = inputOf(code) ?? { name: ast.ref, rest: code.slice(ast.ref.length) }
        const ref = ast.ref === 'inputs' && read.name === 'env' ? undefined : refOf(read.name)
        return ref ? ref + read.rest : undefined
      },
    }
  }
}

/** A loop's body or a catch path, and the nodes in it. */
interface Block {
  inside: ReadonlySet<string>
  arm: 'body' | 'catch'
  /** The name a loop over a list gives each item. */
  item: string | undefined
}

function addTo<T>(map: Map<string, T[]>, key: string, item: T): void {
  const items = map.get(key)
  if (items) items.push(item)
  else map.set(key, [item])
}

function loopItem(data: Doc): string | undefined {
  const item = data.itemVar ?? 'item'
  // Any other is refused when the document is checked.
  return data.loopType === 'forEach' && typeof item === 'string' && isIdentifierName(item)
    ? item
    : undefined
}

/**
 * Every name in an inline step's code, whether or not it declares it: its imports and a `var` in a
 * block are in scope in the graph's own code, and `inlineStepNames` lists neither.
 */
function namesInCode({ type, data }: Node): string[] {
  if (type !== 'step' || data.inline !== true || typeof data.code !== 'string') return []
  return maskNonCode(data.code).match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) ?? []
}
