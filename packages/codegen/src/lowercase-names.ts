import {
  RESERVED_EXPRESSION_REFS,
  inlineStepNames,
  scanExpressions,
  type ArtifactIR,
  type WorkflowNode,
} from '@awaitstep/ir'
import { bareNamesRead } from './code-field-names.js'
import { maskNonCode } from './code-text.js'
import { maskRegexLiterals } from './inline-declarations.js'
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
  const parts: string[] = []
  let at = 0
  for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
    // Two edits of one place: the first stands.
    if (edit.start < at) continue
    parts.push(text.slice(at, edit.start), edit.to)
    at = edit.end
  }
  parts.push(text.slice(at))
  return parts.join('')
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

/** For every place in the code, the bracket that holds it ('' at the top): one pass. */
function holders(masked: string): (at: number) => string {
  const open: string[] = []
  const held: string[] = new Array<string>(masked.length + 1)
  for (let i = 0; i < masked.length; i++) {
    held[i] = open.at(-1) ?? ''
    const char = masked[i]!
    if (char === '{' || char === '(' || char === '[') open.push(char)
    else if (char === '}' || char === ')' || char === ']') open.pop()
  }
  held[masked.length] = open.at(-1) ?? ''
  return (at) => held[at] ?? ''
}

const escaped = (name: string) => name.replace(/\$/g, '\\$')
const anyWord = (name: string) => new RegExp(`(?<![\\w$])${escaped(name)}(?![\\w$])`)
const asWord = (name: string) => new RegExp(`(?<![\\w$.])${escaped(name)}(?![\\w$])`)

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

/** What a rewrite of bare code left for a person to read. */
interface BareCode {
  code: string
  /** Older names that still stand in the code, where the rewrite could not tell what they are. */
  still: string[]
  /** New names the code used for something of its own before. */
  already: string[]
}

/** Where the import statements are: each start of a line inside one, and the names they bring. */
function imports(masked: string): { lines: Set<number>; names: Set<string> } {
  const lines = new Set<number>()
  const names = new Set<string>()
  let offset = 0
  let open = false
  for (const line of masked.split('\n')) {
    const starts = /^\s*import\b(?!\s*[(.])/.test(line)
    if (starts || open) {
      lines.add(offset)
      for (const word of line.matchAll(/[A-Za-z_$][\w$]*/g)) names.add(word[0])
      // The names of an import may run over several lines: until its brace closes.
      if (line.includes('}')) open = false
      else if (line.includes('{')) open = true
      else if (starts) open = false
    }
    offset += line.length + 1
  }
  return { lines, names }
}

/**
 * Code that reads nodes by their bare names (a condition, a loop's
 * collection, an inline step), with those names changed. `{ Sunny }` becomes
 * `{ Sunny: sunny }`, so an object keeps the key it had. A name the code
 * itself declares or imports is its own and stays; what stays is reported.
 */
function inBareCode(code: string, names: Names, theirs: ReadonlySet<string>): BareCode {
  const masked = maskNonCode(code)
  const own = imports(masked)
  const holder = holders(masked)
  const starts = [0]
  for (let i = masked.indexOf('\n'); i !== -1; i = masked.indexOf('\n', i + 1)) starts.push(i + 1)
  const lineStart = (at: number): number => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (starts[middle]! <= at) low = middle
      else high = middle - 1
    }
    return starts[low]!
  }
  const reads = bareNamesRead(code)
  const newNames = new Set(names.values())
  // A read of the new name that nothing around the code answered: it read no node before, and does now.
  const unanswered = reads
    .filter(({ name }) => newNames.has(name) && !theirs.has(name))
    .map(({ name, at }) => ({ start: at, end: at + name.length, to: ' '.repeat(name.length) }))
  const edits = reads.flatMap(({ name, at }) => {
    const to = names.get(name)
    if (to === undefined || own.names.has(name) || own.lines.has(lineStart(at))) return []
    const end = at + name.length
    const shorthand =
      ['{', ','].includes(before(masked, at)) &&
      [',', '}'].includes(after(masked, end)) &&
      holder(at) === '{'
    return [{ start: at, end, to: shorthand ? `${name}: ${to}` : to }]
  })
  // What the rewrite did not touch, as code: text, comments and regular expressions blanked.
  const rest = edited(maskRegexLiterals(masked), [
    ...edits.map((edit) => ({ ...edit, to: ' '.repeat(edit.end - edit.start) })),
    ...unanswered,
  ])
  const still = [...names.keys()].filter((name) => asWord(name).test(rest))
  const already = [...newNames].filter((name) => asWord(name).test(rest))
  return { code: edited(code, edits), still, already }
}

/**
 * A step's module with what it reads from `inputs` renamed: `inputs.Sunny`,
 * `inputs["Sunny"]`, and the keys of `const { Sunny } = inputs` and of a
 * parameter `{ inputs: { Sunny } }`, which keep the local name they gave.
 */
function inModule(code: string, names: Names): { code: string; handedOn: boolean } {
  const masked = maskRegexLiterals(maskNonCode(code))
  // Every bracket's partner and the bracket that holds each place: one pass.
  const pair = new Int32Array(masked.length).fill(-1)
  const parent = new Int32Array(masked.length + 1).fill(-1)
  const stack: number[] = []
  for (let i = 0; i < masked.length; i++) {
    parent[i] = stack.at(-1) ?? -1
    const char = masked[i]!
    if (char === '{' || char === '(' || char === '[') stack.push(i)
    else if (char === '}' || char === ')' || char === ']') {
      const open = stack.pop()
      if (open !== undefined) {
        pair[open] = i
        pair[i] = open
      }
    }
  }
  const edits: { start: number; end: number; to: string }[] = []
  // Where `inputs` stands and the rewrite knows what is read from it.
  const followed = new Set<number>()
  // `inputs.Sunny`, `inputs?.Sunny`, `inputs!.Sunny`.
  for (const match of masked.matchAll(/\binputs\s*(?:!\s*)?(?:\?\s*)?\.\s*([A-Za-z_$][\w$]*)/g)) {
    followed.add(match.index)
    const to = names.get(match[1]!)
    if (to === undefined) continue
    const start = match.index + match[0].length - match[1]!.length
    edits.push({ start, end: start + match[1]!.length, to })
  }
  // A quoted key is text, which the mask blanks: found in the code, where the mask says it is code.
  for (const match of code.matchAll(/\binputs\s*(?:\?\.)?\[\s*(['"])([\w$]+)\1\s*\]/g)) {
    if (masked.slice(match.index, match.index + 6) !== 'inputs') continue
    followed.add(match.index)
    const to = names.get(match[2]!)
    if (to === undefined) continue
    const start = match.index + match[0].indexOf(match[2]!)
    edits.push({ start, end: start + match[2]!.length, to })
  }
  const HEAD = 256
  const pattern = (open: number, close: number): void => {
    // Each entry of the pattern: `Sunny`, `Sunny: mine`, `Sunny = 1`, `...rest`. What an entry holds in brackets is stepped over.
    let entry = open + 1
    for (let i = open + 1; i <= close; i++) {
      const char = masked[i]!
      if (i < close && (char === '{' || char === '[' || char === '(') && pair[i]! > i) {
        i = pair[i]!
        continue
      }
      if (char !== ',' && i !== close) continue
      const whole = i - entry <= HEAD
      const text = masked.slice(entry, Math.min(i, entry + HEAD))
      const key = /^\s*([A-Za-z_$][\w$]*)\s*(:|=|$)/.exec(text)
      const to = key && (key[2] !== '' || whole) ? names.get(key[1]!) : undefined
      if (key && to !== undefined) {
        const start = entry + text.indexOf(key[1]!)
        const end = start + key[1]!.length
        edits.push({ start, end, to: key[2] === ':' ? to : `${to}: ${key[1]}` })
      }
      // A quoted key is text, blanked by the mask: read in the code itself.
      const quoted = /^\s*(['"])([\w$]+)\1\s*:/.exec(code.slice(entry, Math.min(i, entry + HEAD)))
      const quotedTo =
        quoted && text.trimStart().startsWith(':') ? names.get(quoted[2]!) : undefined
      if (quoted && quotedTo !== undefined) {
        const start = entry + quoted[0].indexOf(quoted[2]!)
        edits.push({ start, end: start + quoted[2]!.length, to: quotedTo })
      }
      entry = i + 1
    }
  }
  const lastCode = (end: number): number => {
    let i = end - 1
    while (i >= 0 && /\s/.test(masked[i]!)) i--
    return i
  }
  /**
   * Whether the `{` at `open` is a pattern that takes values apart (a
   * function's parameter, or the left of an `=`) and not an object being
   * built, which may be someone else's `inputs` (a request's body).
   */
  const takesApart = (open: number): boolean => {
    let at = open
    for (let guard = 0; guard < 64; guard++) {
      const holder = parent[at]!
      if (holder === -1) return false
      const end = pair[holder]!
      if (end === -1) return false
      const kind = masked[holder]
      const next = masked.slice(end + 1, end + 240).trimStart()
      if (kind === '{' && /^=(?![=>])/.test(next)) return true
      if (kind === '(') {
        if (next.startsWith('=>')) return true
        // `function name(…) {` and `(…): Type =>`; a call before a block or in `a ? f(…) : b` is neither.
        const head = masked.slice(Math.max(0, holder - 120), holder)
        if (/\bfunction\s*\*?\s*[\w$]*\s*$/.test(head)) return true
        return /^:[^;\n?]{0,200}=>/.test(next)
      }
      at = holder
    }
    return false
  }
  for (const match of masked.matchAll(/\binputs\s*:\s*\{/g)) {
    const open = match.index + match[0].length - 1
    const close = pair[open]!
    if (close === -1 || !takesApart(open)) continue
    followed.add(match.index)
    pattern(open, close)
  }
  for (const match of masked.matchAll(/\}\s*=\s*inputs\b(?!\s+as\b)/g)) {
    const close = match.index
    const open = pair[close]!
    if (open === -1) continue
    followed.add(match.index + match[0].length - 6)
    pattern(open, close)
    // `const { Sunny }: { Sunny: number } = inputs`: the pattern stands before its type.
    const colon = lastCode(open)
    if (masked[colon] !== ':') continue
    const patternClose = lastCode(colon)
    if (masked[patternClose] !== '}') continue
    const patternOpen = pair[patternClose]!
    if (patternOpen !== -1) pattern(patternOpen, patternClose)
  }
  /**
   * `inputs` used in a way the rewrite does not follow: given another name
   * (`const i = inputs`, `{ inputs: i }`), cast, spread or handed to other
   * code, where a node may still be read by its older name.
   */
  let handedOn = false
  for (const match of masked.matchAll(/(?<![\w$])inputs(?![\w$])/g)) {
    if (followed.has(match.index)) continue
    const end = match.index + match[0].length
    const next = masked.slice(end, end + 24).trimStart()
    // `inputs[…]` with a name known only when it runs has a line of its own.
    if (/^(\?\.)?\[/.test(next)) continue
    // `{ inputs }` and `{ inputs, env }`: taken from what the step is given.
    const held = parent[match.index]!
    const spread = masked
      .slice(Math.max(0, match.index - 8), match.index)
      .trimEnd()
      .endsWith('...')
    if (/^[},]/.test(next) && held !== -1 && masked[held] === '{' && !spread) continue
    handedOn = true
    break
  }
  return { code: edited(code, edits), handedOn }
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

const quoted = (list: readonly string[]) => list.map((name) => `\`${name}\``).join(', ')
const stillHas = (list: readonly string[]) =>
  `Its code still has ${quoted(list)}. Check whether ${list.length === 1 ? 'that should be the new name' : 'those should be the new names'}.`

/**
 * What to say of code the change does not rewrite (a project file) that
 * holds a node's older name as a word, or null when it holds none. Text and
 * comments are not read.
 */
export function olderNamesLeftIn(code: string, renamed: readonly RenamedInCode[]): string | null {
  const masked = maskRegexLiterals(maskNonCode(code))
  const left = [...new Set(renamed.map((one) => one.from))].filter((name) =>
    anyWord(name).test(masked),
  )
  return left.length > 0 ? stillHas(left) : null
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
  const newNames = new Set(names.values())
  // Names the workflow gives things that are no node: a loop's item and index, what inline code declares.
  const theirs = new Set(
    document.nodes
      .flatMap((node) =>
        node.type === 'loop'
          ? [node.data.itemVar ?? 'item', node.data.indexVar ?? 'index']
          : node.type === 'step' && node.data.inline === true
            ? inlineStepNames(node)
            : [],
      )
      .filter((name): name is string => typeof name === 'string' && newNames.has(name)),
  )
  const quote = (list: readonly string[]) => list.map((name) => `\`${name}\``).join(', ')
  const nodes = document.nodes.map((node): WorkflowNode => {
    const still = new Set<string>()
    const already = new Set<string>()
    const bare = (text: string): string => {
      const result = inBareCode(inExpressions(text, names), names, theirs)
      for (const name of result.still) still.add(name)
      for (const name of result.already) already.add(name)
      return result.code
    }
    // A `{{…}}` that read something of the workflow's own under a name a node now has.
    const expressions = (text: string): string => {
      if (text.includes('{{')) {
        for (const span of scanExpressions(text)) {
          if (theirs.has(span.ast.ref)) already.add(span.ast.ref)
        }
      }
      return inExpressions(text, names)
    }
    const { code, ...settings } = node.data
    const data = deep(settings, expressions) as WorkflowNode['data']
    const written = withCodeFields({ ...node, data }, bare)
    if (node.type === 'loop') {
      for (const own of [node.data.itemVar ?? 'item', node.data.indexVar ?? 'index']) {
        if (typeof own === 'string' && newNames.has(own)) already.add(own)
      }
    }
    let result: WorkflowNode
    if (node.type !== 'step' || typeof code !== 'string') {
      result =
        'code' in node.data
          ? {
              ...written,
              data: { ...written.data, code: typeof code === 'string' ? expressions(code) : code },
            }
          : written
    } else if (node.data.inline === true) {
      // A name the code declares under a node's name would be read as the node's by the rest.
      const clash = inlineStepNames(node).filter((name) => taken.has(name))
      if (clash.length > 0) {
        unsure.push({
          nodeId: node.id,
          message: `Its code declares ${quote(clash)}, also used as a node’s name. Check that later code reads the right one.`,
        })
      }
      result = { ...written, data: { ...written.data, code: bare(code) } }
      for (const name of clash) {
        already.delete(name)
        still.delete(name)
      }
    } else {
      const from = old.get(node.id)
      const to = now.get(node.id)
      const follows = from && to && stepFunctionName(code) === from
      const rewritten = inModule(follows ? renameStepFunction(code, from, to) : code, names)
      const module = inExpressions(rewritten.code, names)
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
      // `inputs` handed on under another name: what reads it there was not followed.
      if (rewritten.handedOn) {
        for (const name of names.keys()) if (anyWord(name).test(module)) still.add(name)
      }
      // A name a loop gives its item, read from `inputs` beside a node that now has that name.
      for (const name of theirs) if (anyWord(name).test(maskNonCode(code))) already.add(name)
      result = { ...written, data: { ...written.data, code: module } }
    }
    if (still.size > 0) {
      const list = [...still]
      unsure.push({
        nodeId: node.id,
        message: stillHas(list),
      })
    }
    if (already.size > 0) {
      unsure.push({
        nodeId: node.id,
        message: `It already used ${quote([...already])} for something else, and ${already.size === 1 ? 'a node now has that name' : 'nodes now have those names'} too. Check that it reads the right one.`,
      })
    }
    return result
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
