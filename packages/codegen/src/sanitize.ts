import { isBuiltinNodeType, isExportedName } from '@awaitstep/ir'

// How a node's variable is named lives in the IR package, whose migration reads names too.
export {
  RESERVED_VAR_NAMES,
  buildVarNameMap,
  type NamedNodes,
  isExportedName,
  sanitizeIdentifier,
  stripExportPrefix,
} from '@awaitstep/ir'

/**
 * Builtin node kinds a function's response can include — the ones carrying
 * an `export` field of their own. Template nodes read it too (see
 * `isExportableNodeType`); the node schema refuses `export` as their field.
 */
export const EXPORTABLE_NODE_TYPES: ReadonlySet<string> = new Set([
  'step',
  'http_request',
  'sub_workflow',
  'sub_script',
])

/**
 * Whether a node's `export` field means "Return this value": the exportable
 * builtin kinds, and every template node (custom and marketplace), whose
 * `export`/`exportAs` are placement settings codegen never passes to the
 * template (and a Library node may not declare as config fields).
 */
export function isExportableNodeType(type: string): boolean {
  return EXPORTABLE_NODE_TYPES.has(type) || !isBuiltinNodeType(type)
}

/**
 * Kinds whose value is in a function's response unless the node opts out: a
 * sub-workflow's handle or a sub-script's output is usually needed later, so
 * the switch starts on. A step and an HTTP call start off — a response should
 * carry what the author asked for, not every call the graph made.
 */
export const DEFAULT_EXPORTED_NODE_TYPES: ReadonlySet<string> = new Set([
  'sub_workflow',
  'sub_script',
])

/** What a response key may look like: a plain identifier, so `graph.<key>` reads. */
export const EXPORT_KEY_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/** An identifier that becomes a property: `__proto__` in an object literal sets the prototype instead. */
export function isValidExportKey(key: string): boolean {
  return EXPORT_KEY_RE.test(key) && key !== '__proto__'
}

/**
 * Whether a function returns this node's value. The legacy `EXPORT_` name
 * marker wins, then the node's own `export` field, then the kind's default.
 * Only an exportable kind reads the field, so a registry node's own `export`
 * config never changes the response.
 */
export function isExportedNode(node: {
  type: string
  name: string
  data?: Record<string, unknown>
}): boolean {
  // The legacy name marker is authoritative: the canvas disables the switch
  // when a name carries it, so a stale `export: false` must not undo it.
  if (isExportedName(node.name)) return true
  if (isExportableNodeType(node.type)) {
    if (node.data?.export === false) return false
    if (node.data?.export === true) return true
  }
  return DEFAULT_EXPORTED_NODE_TYPES.has(node.type)
}

/**
 * The key an exported node's value is returned under: its `exportAs` when
 * that is an identifier, else its variable name.
 */
export function exportKeyFor(node: { data?: Record<string, unknown> }, varName: string): string {
  const key = node.data?.exportAs
  return typeof key === 'string' && isValidExportKey(key) ? key : varName
}

export function deduplicateStepNames(names: string[]): Map<string, string> {
  const result = new Map<string, string>()
  const counts = new Map<string, number>()

  for (const name of names) {
    const count = counts.get(name) ?? 0
    counts.set(name, count + 1)
    if (count === 0) {
      result.set(name, name)
    } else {
      result.set(`${name}_${count}`, `${name} (${count})`)
    }
  }

  return result
}
