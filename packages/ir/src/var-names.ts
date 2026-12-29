import { GENERATED_NAMES } from './generated-names.js'
import { JS_RESERVED_WORDS } from './identifiers.js'
import type { NameStyle } from './types.js'

export function sanitizeIdentifier(name: string): string {
  return name
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/^(\d)/, '_$1')
    .replace(/_+/g, '_')
    .replace(/_$/, '')
}

const EXPORT_PREFIX_RE = /^EXPORT_(.+)$/

/**
 * In script mode, a node whose display name starts with `EXPORT_` is exposed
 * on the `graph` object the user's fetch handler receives. The prefix is a
 * pure marker — it's stripped from the resulting var/key name.
 */
export function isExportedName(name: string): boolean {
  return EXPORT_PREFIX_RE.test(name)
}

/**
 * Strip the `EXPORT_` marker from a node name so the var/key is the clean
 * identifier the user wrote (e.g. `EXPORT_DirectMail` → `DirectMail`).
 * Returns the original name if no marker is present.
 */
export function stripExportPrefix(name: string): string {
  const m = EXPORT_PREFIX_RE.exec(name)
  return m ? m[1]! : name
}

/**
 * Globals a step's code is likely to call. A step module's function is named
 * after the step, so a step called `fetch` would shadow `fetch` inside its own
 * body and call itself; `sanitizeIdentifier` keeps case, so the list does too.
 */
const RUNTIME_GLOBALS = [
  // ECMAScript
  'Object',
  'Function',
  'Array',
  'Number',
  'Boolean',
  'String',
  'Symbol',
  'BigInt',
  'Promise',
  'RegExp',
  'Error',
  'AggregateError',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
  'JSON',
  'Math',
  'Intl',
  'Reflect',
  'Proxy',
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'WeakRef',
  'FinalizationRegistry',
  'ArrayBuffer',
  'SharedArrayBuffer',
  'DataView',
  'Atomics',
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'Float32Array',
  'Float64Array',
  'BigInt64Array',
  'BigUint64Array',
  'Iterator',
  'parseInt',
  'parseFloat',
  'isNaN',
  'isFinite',
  'Infinity',
  'NaN',
  'undefined',
  'encodeURI',
  'encodeURIComponent',
  'decodeURI',
  'decodeURIComponent',
  'escape',
  'unescape',
  'eval',
  'arguments',
  // Web and Workers
  'fetch',
  'console',
  'Request',
  'Response',
  'Headers',
  'URL',
  'URLSearchParams',
  'URLPattern',
  'TextEncoder',
  'TextDecoder',
  'TextEncoderStream',
  'TextDecoderStream',
  'atob',
  'btoa',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'queueMicrotask',
  'structuredClone',
  'reportError',
  'performance',
  'navigator',
  'caches',
  'scheduler',
  'self',
  'origin',
  'Blob',
  'File',
  'FormData',
  'AbortController',
  'AbortSignal',
  'Event',
  'EventTarget',
  'CustomEvent',
  'DOMException',
  'ReadableStream',
  'WritableStream',
  'TransformStream',
  'CompressionStream',
  'DecompressionStream',
  'WebSocket',
  'WebSocketPair',
  'MessageChannel',
  'MessagePort',
  'Cache',
  'CacheStorage',
  'Crypto',
  'SubtleCrypto',
  'CryptoKey',
  'HTMLRewriter',
  'EventSource',
  'Worker',
  'process',
  'Buffer',
  'require',
  'module',
  'exports',
  'window',
  'document',
  'location',
]

/**
 * Names the generated body binds itself — the run's aliases, the step
 * primitives and the language's own keywords — so a node called "step",
 * "env" or "class" never shadows or breaks them.
 */
export const RESERVED_VAR_NAMES: ReadonlySet<string> = new Set([
  ...JS_RESERVED_WORDS,
  ...RUNTIME_GLOBALS,
  ...GENERATED_NAMES,
  'globalThis',
  'crypto',
  'Date',
])

/** Nodes to name, with how their document writes names. */
export interface NamedNodes {
  nodes: readonly { id: string; name: string }[]
  nameStyle?: NameStyle | undefined
}

/** A name typed as one word of code, such as `fetchOrder`. */
const CAMEL_CASE = /^[a-z][a-zA-Z0-9]*$/

function styled(name: string, style: NameStyle | undefined): string {
  return style !== 'lowercase' || CAMEL_CASE.test(name) ? name : name.toLowerCase()
}

/**
 * `ir` as a save stores it, with how its code writes names settled once: what it asks for, else
 * what the version `before` it does, else lowercase for a first version. A stored document holds
 * `lowercase` or nothing, so one from before the field stays as it is.
 */
export function withNameStyle<T extends { nameStyle?: NameStyle }>(
  ir: T,
  before: { nameStyle?: unknown } | null,
): T {
  const { nameStyle, ...rest } = ir
  const style = nameStyle ?? (before ? before.nameStyle : 'lowercase')
  return (style === 'lowercase' ? { ...rest, nameStyle: 'lowercase' } : rest) as T
}

/**
 * Build a map from node ID to a unique, human-readable variable name
 * derived from the node's name (not its ID). A bare list of nodes is named as typed.
 */
export function buildVarNameMap(of: NamedNodes | NamedNodes['nodes']): Map<string, string> {
  const { nodes, nameStyle } = 'nodes' in of ? of : { nodes: of, nameStyle: undefined }
  const map = new Map<string, string>()
  const used = new Set<string>()
  // Where each base's suffix search resumes: a document with thousands of
  // identically-named steps would otherwise rescan `_2…_n` for every one.
  const nextSuffix = new Map<string, number>()

  for (const node of nodes) {
    // Drop the `EXPORT_` marker (if any) before sanitizing — the prefix is a
    // marker, not part of the identifier.
    let base = styled(sanitizeIdentifier(stripExportPrefix(node.name)), nameStyle)
    if (!base) base = styled(sanitizeIdentifier(node.id), nameStyle)
    if (RESERVED_VAR_NAMES.has(base)) base = `${base}_node`

    // Unique against every name handed out so far — not a per-base count,
    // which let `q`, `q`, `q_2` collide on `q_2`.
    let varName = base
    if (used.has(varName)) {
      let n = nextSuffix.get(base) ?? 2
      while (used.has(`${base}_${n}`)) n++
      varName = `${base}_${n}`
      nextSuffix.set(base, n + 1)
    }
    used.add(varName)
    map.set(node.id, varName)
  }

  return map
}
