import { MAX_JSON_DEPTH } from './expressions/json-fields.js'
import { scanExpressions } from './expressions/parse.js'
import { codeInBraces, scanDollarBraces } from './expressions/typed-dollar.js'
import { MAX_GRAPH_EDGES, MAX_GRAPH_NODES } from './graph-size.js'
import { JS_RESERVED_WORDS } from './identifiers.js'
import { runNamesOf, type RunNames } from './run-names.js'
import { isBuiltinNodeType, type NameStyle } from './types.js'

type Doc = Record<string, unknown>

const isObject = (value: unknown): value is Doc =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * Up to version 3 a `${…}` typed in an HTTP node's URL, headers and query
 * values, or in a registry or custom node's field, ran as code. It is text
 * now, so one that worked is rewritten: a reference to the `{{…}}` that reads
 * the same value, and anything else that may have run to a `{{${…}}}` the
 * expression check refuses, for its author to move to a step. A string is left
 * as typed only when it can't have worked: it reads a plain name the run
 * doesn't have, or is no code.
 *
 * `raw` may be anything a stored document holds.
 */
export function migrateTypedDollar(
  nodes: readonly unknown[],
  edges: unknown,
  nameStyle?: NameStyle,
): unknown[] {
  // Refused by size right after this: not worth reading.
  if (nodes.length > MAX_GRAPH_NODES) return [...nodes]
  if (Array.isArray(edges) && edges.length > MAX_GRAPH_EDGES) return [...nodes]
  // Most documents hold none: nothing about the graph is worked out for them.
  let namesAt: ReturnType<typeof runNamesOf> | undefined
  return nodes.map((node) => {
    if (!isObject(node) || !isObject(node.data)) return node
    if (typeof node.id !== 'string' || typeof node.type !== 'string') return node
    const http = node.type === 'http_request'
    if (!http && isBuiltinNodeType(node.type)) return node
    const nodeId = node.id
    let names: RunNames | undefined
    const rewrite = (text: string): string => {
      if (!text.includes('${')) return text
      namesAt ??= runNamesOf(nodes, edges, nameStyle)
      names ??= namesAt(nodeId, http)
      return rewriteText(text, http, names)
    }
    const data = http ? rewriteHttp(node.data, rewrite) : rewriteStrings(node.data, rewrite, 0)
    return data === node.data ? node : { ...node, data }
  })
}

function rewriteHttp(data: Doc, rewrite: (text: string) => string): Doc {
  const strings = (value: unknown) =>
    isObject(value)
      ? mapValues(value, (item) => (typeof item === 'string' ? rewrite(item) : item))
      : value
  return mapValues(data, (value, key) => {
    if (key === 'url') return typeof value === 'string' ? rewrite(value) : value
    return key === 'headers' || key === 'queryParams' ? strings(value) : value
  })
}

/** The value with every string in it rewritten: the same object when none changed. */
function rewriteStrings<T>(value: T, rewrite: (text: string) => string, depth: number): T {
  if (typeof value === 'string') return rewrite(value) as T
  if (value === null || typeof value !== 'object' || depth > MAX_JSON_DEPTH) return value
  if (Array.isArray(value)) {
    const items = value.map((item) => rewriteStrings(item, rewrite, depth + 1))
    return items.some((item, index) => item !== value[index]) ? (items as T) : value
  }
  return mapValues(value as Doc, (item) => rewriteStrings(item, rewrite, depth + 1)) as T
}

function mapValues(value: Doc, map: (item: unknown, key: string) => unknown): Doc {
  const entries = Object.entries(value).map(([key, item]) => [key, map(item, key)] as const)
  return entries.some(([key, item]) => item !== value[key]) ? Object.fromEntries(entries) : value
}

/** Whether a registry or custom node ran the text: one with a `${` and a `}` after it on a line. */
const closesOnALine = (text: string) =>
  text.split(/[\n\r\u2028\u2029]/).some((line) => {
    const open = line.indexOf('${')
    return open !== -1 && line.includes('}', open)
  })

function rewriteText(text: string, http: boolean, names: RunNames): string {
  const expressions = scanExpressions(text)
  if (expressions.length === 0) {
    const ran = http || closesOnALine(text)
    return (ran && rewritePart(text, names, false)) || text
  }
  // Beside a `{{…}}`, only an HTTP node ran a `${…}`, and only one with no braces inside.
  if (!http) return text
  let out = ''
  let at = 0
  for (const { start, end, raw } of [...expressions, { start: text.length, end: 0, raw: '' }]) {
    const part = rewritePart(text.slice(at, start), names, true)
    if (part === undefined) return text
    out += part + raw
    at = end
  }
  return out
}

/** Undefined when the text could not have worked: it is left as typed. */
function rewritePart(text: string, names: RunNames, flat: boolean): string | undefined {
  const { spans, closed } = flat
    ? {
        spans: [...text.matchAll(/\$\{([^{}]*)\}/g)].map((match) => ({
          content: match[1]!,
          start: match.index,
          end: match.index + match[0].length,
        })),
        closed: true,
      }
    : scanDollarBraces(text)
  if (!closed) return undefined
  let out = ''
  let at = 0
  for (const { content, start, end } of spans) {
    const value = rewriteSpan(content, names)
    if (value === undefined) return undefined
    out += text.slice(at, start) + (value ?? text.slice(start, end))
    at = end
  }
  return out + text.slice(at)
}

/** Null for one that read nothing (`${1}`, `${URL}`): it is text. Undefined when it could not run. */
function rewriteSpan(content: string, names: RunNames): string | null | undefined {
  const code = content.trim()
  // A backslash was kept as one: a `{{…}}` would read it as an escape.
  const expression = code.includes('\\') ? undefined : names.expressionFor(code)
  if (expression !== undefined && readsWhole(`{{${expression}}}`)) return `{{${expression}}}`
  if (code === '' || NOT_CODE.test(code)) return undefined
  const path = PATH.exec(code)
  if (path) {
    const root = path[1]!
    if (names.reads(code, root)) return codeInBraces(content)
    if (LANGUAGE_VALUES.has(root)) return root === code ? null : codeInBraces(content)
    return undefined
  }
  return isLiteral(code) ? null : codeInBraces(content)
}

/** Whether text is read as one expression: one too long, or with a `}}` in its fallback, is not. */
function readsWhole(text: string): boolean {
  const [span] = scanExpressions(text)
  return span?.start === 0 && span.end === text.length
}

/** A name and a path into it: what a placeholder looks like. */
const PATH = /^([A-Za-z_$][\w$]*)(?:(?:\?\.|\.)[\w$]+|\[\s*(?:\d+|"[^"\\]*"|'[^'\\]*')\s*\])*$/

/**
 * What no expression of the language starts with: a shell's `HOME:-/root`, `#list`, `list[@]` and
 * `name%%.*`, words with nothing between them (`your name`), and a word the language keeps.
 */
const NOT_CODE = new RegExp(
  [
    '^[\\w$]+\\s*:',
    '^#',
    '^\\w+\\[[@*]\\]',
    '^\\w+(?:%%|##|\\^\\^|,,)',
    '^(?!(?:new|typeof|await|void|delete|async|function|class)\\s)[\\w$]+\\s+(?!(?:in|instanceof|as|satisfies)\\b)[\\w$]',
    `^(?:${JS_RESERVED_WORDS.filter((word) => !['this', 'true', 'false', 'null'].includes(word)).join('|')})$`,
  ].join('|'),
)

/** Whether code is numbers and strings, and what works one out from others. */
const isLiteral = (code: string) =>
  !/[^\d\s.+\-*/%()<>=!?:,&|^~]/.test(code.replace(/"[^"\\]*"|'[^'\\]*'/g, ''))

/** What the language has with no name of the run in it. Alone it is a placeholder (`${URL}`). */
const LANGUAGE_VALUES = new Set(
  (
    'this true false null undefined NaN Infinity Array atob BigInt Boolean btoa Buffer caches ' +
    'console crypto Date decodeURIComponent encodeURIComponent Error fetch global globalThis Headers Intl ' +
    'isNaN JSON Map Math navigator Number Object parseFloat parseInt performance process ' +
    'Promise RegExp Request Response self Set String Symbol TextDecoder TextEncoder URL ' +
    'URLSearchParams'
  ).split(' '),
)
