import {
  RESERVED_EXPRESSION_REFS,
  inlineStepNames,
  scanExpressions,
  type ArtifactIR,
  type WorkflowNode,
} from '@awaitstep/ir'
import { bareNamesRead } from './code-field-names.js'
import { maskNonCode } from './code-text.js'
import { computeVarNames } from './context.js'
import { exportPlan } from './graph/export-plan.js'
import { isValidExportKey } from './sanitize.js'
import { renameStepFunction, stepFunctionName } from './step-module.js'

/**
 * A workflow from before names were lowercased, moved over: "Sunny" is
 * `sunny` in its code from here on, as in a workflow made today. Everything
 * that read a node by its old name reads it by the new one, and a function
 * answers under the keys it answered under before.
 */

/** A node whose name in code changed. */
export interface RenamedInCode {
  nodeId: string
  /** The node's name, as the canvas shows it. */
  name: string
  from: string
  to: string
}

/** A place the rewrite could not be sure of: someone reads it before trusting the result. */
export interface UnsureRename {
  nodeId: string
  message: string
}

export interface LowercaseNamesResult {
  /** The document with lowercase names; the one given when it already had them. */
  document: ArtifactIR
  renamed: RenamedInCode[]
  unsure: UnsureRename[]
}

type Names = ReadonlyMap<string, string>

/** `text` with each `[start, end)` replaced, the edits given in any order. */
function edited(
  text: string,
  edits: readonly { start: number; end: number; to: string }[],
): string {
  let out = text
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.to + out.slice(edit.end)
  }
  return out
}

/** `{{Sunny.total}}` as `{{sunny.total}}`: only the node an expression starts at. */
function inExpressions(text: string, names: Names): string {
  if (!text.includes('{{')) return text
  const edits = scanExpressions(text).flatMap((span) => {
    const ref = span.ast.ref
    const to = RESERVED_EXPRESSION_REFS.has(ref) ? undefined : names.get(ref)
    if (to === undefined) return []
    const start = span.start + span.raw.indexOf(ref)
    return [{ start, end: start + ref.length, to }]
  })
  return edited(text, edits)
}

/** Every text in a node's settings, however deep, through `rewrite`. */
function deep(value: unknown, rewrite: (text: string) => string, depth = 0): unknown {
  if (typeof value === 'string') return rewrite(value)
  if (depth > 32 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((item) => deep(item, rewrite, depth + 1))
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, deep(item, rewrite, depth + 1)]),
  )
}

/** The bracket that holds the code at `at`, or '' at the top. */
function holder(masked: string, at: number): string {
  const open: string[] = []
  for (let i = 0; i < at; i++) {
    const char = masked[i]!
    if (char === '{' || char === '(' || char === '[') open.push(char)
    else if (char === '}' || char === ')' || char === ']') open.pop()
  }
  return open.at(-1) ?? ''
}

const before = (masked: string, at: number): string => {
  let i = at - 1
  while (i >= 0 && /\s/.test(masked[i]!)) i--
  return masked[i] ?? ''
}
const after = (masked: string, at: number): string => {
  let i = at
  while (i < masked.length && /\s/.test(masked[i]!)) i++
  return masked[i] ?? ''
}

/**
 * Code that reads nodes by their bare names (a condition, a loop's
 * collection, an inline step), with those names changed. `{ Sunny }` becomes
 * `{ Sunny: sunny }`, so an object keeps the key it had. A name the code
 * itself declares or imports is its own and stays.
 */
function inBareCode(code: string, names: Names): string {
  const masked = maskNonCode(code)
  const importLines = new Set<number>()
  const own = new Set<string>()
  let offset = 0
  for (const line of masked.split('\n')) {
    if (/^\s*import\b(?!\s*[(.])/.test(line)) {
      importLines.add(offset)
      for (const word of line.matchAll(/[A-Za-z_$][\w$]*/g)) own.add(word[0])
    }
    offset += line.length + 1
  }
  const lineStart = (at: number) => masked.lastIndexOf('\n', at - 1) + 1
  const edits = bareNamesRead(code).flatMap(({ name, at }) => {
    const to = names.get(name)
    if (to === undefined || own.has(name) || importLines.has(lineStart(at))) return []
    const end = at + name.length
    const shorthand =
      ['{', ','].includes(before(masked, at)) &&
      [',', '}'].includes(after(masked, end)) &&
      holder(masked, at) === '{'
    return [{ start: at, end, to: shorthand ? `${name}: ${to}` : to }]
  })
  return edited(code, edits)
}

/**
 * A step's module with what it reads from `inputs` renamed: `inputs.Sunny`,
 * `inputs["Sunny"]`, and the keys of `const { Sunny } = inputs` and of a
 * parameter `{ inputs: { Sunny } }`, which keep the local name they gave.
 */
function inModule(code: string, names: Names): string {
  const masked = maskNonCode(code)
  const edits: { start: number; end: number; to: string }[] = []
  for (const match of masked.matchAll(/\binputs\s*\??\.\s*([A-Za-z_$][\w$]*)/g)) {
    const to = names.get(match[1]!)
    if (to === undefined) continue
    const start = match.index + match[0].length - match[1]!.length
    edits.push({ start, end: start + match[1]!.length, to })
  }
  // A quoted key is text, which the mask blanks: found in the code, where the mask says it is code.
  for (const match of code.matchAll(/\binputs\s*(?:\?\.)?\[\s*(['"])([\w$]+)\1\s*\]/g)) {
    const to = names.get(match[2]!)
    if (to === undefined || masked.slice(match.index, match.index + 6) !== 'inputs') continue
    const start = match.index + match[0].indexOf(match[2]!)
    edits.push({ start, end: start + match[2]!.length, to })
  }
  const pattern = (open: number, close: number): void => {
    // Each entry of the pattern, at its own depth: `Sunny`, `Sunny: mine`, `Sunny = 1`, `...rest`.
    let entry = open + 1
    let depth = 0
    for (let i = open + 1; i <= close; i++) {
      const char = masked[i]!
      if (char === '{' || char === '[' || char === '(') depth++
      else if (i < close && (char === '}' || char === ']' || char === ')')) depth--
      if (depth > 0 || (char !== ',' && i !== close)) continue
      const text = masked.slice(entry, i)
      const key = /^\s*([A-Za-z_$][\w$]*)\s*(:|=|$)/.exec(text)
      const to = key ? names.get(key[1]!) : undefined
      if (key && to !== undefined) {
        const start = entry + text.indexOf(key[1]!)
        const end = start + key[1]!.length
        edits.push({ start, end, to: key[2] === ':' ? to : `${to}: ${key[1]}` })
      }
      entry = i + 1
    }
  }
  const closing = (open: number): number => {
    let depth = 0
    for (let i = open; i < masked.length; i++) {
      if (masked[i] === '{') depth++
      else if (masked[i] === '}' && --depth === 0) return i
    }
    return -1
  }
  for (const match of masked.matchAll(/\binputs\s*:\s*\{/g)) {
    const open = match.index + match[0].length - 1
    const close = closing(open)
    if (close !== -1) pattern(open, close)
  }
  for (const match of masked.matchAll(/\}\s*=\s*inputs\b/g)) {
    const close = match.index
    let depth = 0
    let open = -1
    for (let i = close; i >= 0; i--) {
      if (masked[i] === '}') depth++
      else if (masked[i] === '{' && --depth === 0) {
        open = i
        break
      }
    }
    if (open !== -1) pattern(open, close)
  }
  return edited(code, edits)
}

/** The fields generated code writes as code, as they are. */
function withCodeFields(node: WorkflowNode, rewrite: (code: string) => string): WorkflowNode {
  const text = (value: unknown) => (typeof value === 'string' ? rewrite(value) : value)
  if (node.type === 'branch' && Array.isArray(node.data.branches)) {
    const branches = node.data.branches.map((branch: unknown) =>
      branch !== null && typeof branch === 'object' && 'condition' in branch
        ? { ...branch, condition: text(branch.condition) }
        : branch,
    )
    return { ...node, data: { ...node.data, branches } }
  }
  if (node.type === 'loop') {
    const field = node.data.loopType === 'forEach' ? 'collection' : 'condition'
    return field in node.data
      ? { ...node, data: { ...node.data, [field]: text(node.data[field]) } }
      : node
  }
  if (node.type === 'break' && 'condition' in node.data) {
    return { ...node, data: { ...node.data, condition: text(node.data.condition) } }
  }
  return node
}

/**
 * The document with lowercase names in its code. A document that has them
 * already comes back as it is, with nothing renamed.
 */
export function toLowercaseNames(document: ArtifactIR): LowercaseNamesResult {
  if (document.nameStyle === 'lowercase') return { document, renamed: [], unsure: [] }
  const old = computeVarNames({ nodes: document.nodes, nameStyle: undefined })
  const now = computeVarNames({ nodes: document.nodes, nameStyle: 'lowercase' })
  const names = new Map<string, string>()
  const renamed: RenamedInCode[] = []
  for (const node of document.nodes) {
    const from = old.get(node.id)
    const to = now.get(node.id)
    if (!from || !to || from === to) continue
    names.set(from, to)
    renamed.push({ nodeId: node.id, name: node.name, from, to })
  }
  const unsure: UnsureRename[] = []
  const lowercase = (nodes: WorkflowNode[]): ArtifactIR => ({
    ...document,
    nodes,
    nameStyle: 'lowercase',
  })
  if (names.size === 0) return { document: lowercase(document.nodes), renamed, unsure }

  const taken = new Set([...names.keys(), ...names.values()])
  const nodes = document.nodes.map((node): WorkflowNode => {
    const { code, ...settings } = node.data
    const data = deep(settings, (text) => inExpressions(text, names)) as WorkflowNode['data']
    const written = withCodeFields({ ...node, data }, (text) => inBareCode(text, names))
    if (node.type !== 'step' || typeof code !== 'string') {
      return 'code' in node.data ? { ...written, data: { ...written.data, code } } : written
    }
    if (node.data.inline === true) {
      // A name the code declares under a node's name would be read as the node's by the rest.
      const clash = inlineStepNames(node).filter((name) => taken.has(name))
      if (clash.length > 0) {
        unsure.push({
          nodeId: node.id,
          message: `Its code declares ${clash.map((name) => `\`${name}\``).join(', ')}, also used as a node’s name. Check that later code reads the right one.`,
        })
      }
      return { ...written, data: { ...written.data, code: inBareCode(code, names) } }
    }
    const from = old.get(node.id)
    const to = now.get(node.id)
    const follows = from && to && stepFunctionName(code) === from
    const module = inModule(follows ? renameStepFunction(code, from, to) : code, names)
    const masked = maskNonCode(module)
    // The mask blanks a quoted key, quotes and all: what follows the bracket is read in the code.
    const computed = [...masked.matchAll(/\binputs\s*(?:\?\.)?\[/g)].some(
      (match) => !/^\s*['"]/.test(module.slice(match.index + match[0].length)),
    )
    if (computed) {
      unsure.push({
        nodeId: node.id,
        message:
          'Its code reads `inputs[…]` with a name that is only known when it runs. Check that it matches the new names.',
      })
    }
    return { ...written, data: { ...written.data, code: module } }
  })

  // A function's callers read its answer by key: each key stays what it was.
  const keysBefore = document.kind === 'script' ? exportPlan(document) : new Map()
  const keep = (graph: ArtifactIR): ArtifactIR => {
    const plan = exportPlan(graph)
    return {
      ...graph,
      nodes: graph.nodes.map((node) => {
        const was = keysBefore.get(node.id)?.key
        if (was === undefined || plan.get(node.id)?.key === was) return node
        if (typeof node.data.exportAs === 'string' || !isValidExportKey(was)) return node
        return { ...node, data: { ...node.data, exportAs: was } }
      }),
    }
  }
  const converted = keysBefore.size > 0 ? keep(lowercase(nodes)) : lowercase(nodes)
  if (keysBefore.size > 0) {
    const plan = exportPlan(converted)
    for (const [nodeId, entry] of keysBefore) {
      if (plan.get(nodeId)?.key === entry.key) continue
      unsure.push({
        nodeId,
        message: `The Function’s response had this value as \`${entry.key}\`. To keep that name, set it as the node’s “Response key” (\`exportAs\` in code).`,
      })
    }
  }
  return { document: converted, renamed, unsure }
}
