import {
  isArmEdgeOf,
  type ValidationError,
  type WorkflowIR,
  type WorkflowNode,
} from '@awaitstep/ir'
import { maskNonCode } from './code-text.js'
import { containerArms, topologicalSort } from './dag.js'
import { GenerateInputError } from './errors.js'
import { exportPlan } from './graph/export-plan.js'
import { maskRegexLiterals } from './inline-declarations.js'

/** How far before a `{` a TypeScript return type is looked for. */
const RETURN_TYPE_REACH = 200

/** Words before `(…) {` that open a plain block, not a function's body. */
const BLOCK_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'await'])

/**
 * Each `)` → its `(`, so the word before a `(…)` is found in one step, and
 * the word ending at or before `end`.
 */
function parenScan(text: string) {
  const openOf = new Map<number, number>()
  const parens: number[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') parens.push(i)
    else if (text[i] === ')' && parens.length > 0) openOf.set(i, parens.pop()!)
  }
  const wordBefore = (end: number): string => {
    let i = end
    while (i >= 0 && /\s/.test(text[i]!)) i -= 1
    const last = i
    while (i >= 0 && /[\w$]/.test(text[i]!)) i -= 1
    return text.slice(i + 1, last + 1)
  }
  return { openOf, wordBefore }
}

/**
 * Whether inline code has a `return` outside any function it defines: one
 * that, pasted into the generated body, returns from the run itself. One
 * pass over the code with strings, comments and regular expressions blanked.
 */
export function returnsFromBody(code: string): boolean {
  if (!/\breturn\b/.test(code)) return false
  const text = maskRegexLiterals(maskNonCode(code))
  const { openOf, wordBefore } = parenScan(text)
  /** Whether the `{` at `at` opens a function's body. */
  const opensFunction = (at: number): boolean => {
    let i = at - 1
    while (i >= 0 && /\s/.test(text[i]!)) i -= 1
    if (text[i] === '>' && text[i - 1] === '=') return true
    if (text[i] !== ')') {
      // A TypeScript return type between the parameters and the body:
      // `): Promise<T> {`. Looked for in a short stretch, so it stays linear.
      const from = Math.max(0, at - RETURN_TYPE_REACH)
      const typed = /\)\s*:[^;{}()=]*$/.exec(text.slice(from, at))
      if (!typed) return false
      const open = openOf.get(from + typed.index)
      if (open === undefined) return false
      // Only a named function or method has a return type there: a `(…) :`
      // with no name before it is a ternary's branch (`c ? (a) : b`).
      let before = open - 1
      while (before >= 0 && /\s/.test(text[before]!)) before -= 1
      const word = wordBefore(open - 1)
      // `case kind("a"): {` is a case's block, not a method's body.
      const statement = text.slice(Math.max(0, open - RETURN_TYPE_REACH), open)
      if (/(?<![\w$.])case(?![\w$])[^;{}]*$/.test(statement)) return false
      return text[before] === '>' || (word !== '' && !BLOCK_KEYWORDS.has(word))
    }
    const open = openOf.get(i)
    if (open === undefined) return false
    return !BLOCK_KEYWORDS.has(wordBefore(open - 1))
  }
  /** A `return` used as a name: `it.return()`, `{ return: 1 }`. */
  const isName = (at: number): boolean => {
    let before = at - 1
    while (before >= 0 && /\s/.test(text[before]!)) before -= 1
    let after = at + 6
    while (after < text.length && /\s/.test(text[after]!)) after += 1
    return text[before] === '.' || text[after] === ':'
  }
  const functions: boolean[] = []
  let inFunction = 0
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '{') {
      const fn = opensFunction(i)
      functions.push(fn)
      if (fn) inFunction += 1
    } else if (char === '}') {
      if (functions.pop()) inFunction -= 1
    } else if (
      inFunction === 0 &&
      char === 'r' &&
      text.startsWith('return', i) &&
      !/[\w$]/.test(text[i - 1] ?? '') &&
      !/[\w$]/.test(text[i + 6] ?? '') &&
      !isName(i)
    ) {
      return true
    }
  }
  return false
}

/** Statements that leave the code they are in: nothing written after one runs. */
const LEAVING_WORDS = new Set(['return', 'throw', 'break', 'continue'])
/**
 * Words whose `(…)` makes the statement after it conditional; `await` is
 * `for await (…)`. A `while` that ends a `do … while` is read as a loop too,
 * which only keeps an end mark that cannot run.
 */
const CONDITION_HEADS = new Set(['if', 'for', 'while', 'with', 'await'])

/**
 * Whether inline code always leaves before its end: a `return`, `throw`,
 * `break` or `continue` outside every bracket it opens and not the body of
 * a braceless `if`, `else` or loop. Whatever follows such a statement never
 * runs. One pass over the code with strings, comments and regular
 * expressions blanked.
 */
export function leavesUnconditionally(code: string): boolean {
  if (!/\b(?:return|throw|break|continue)\b/.test(code)) return false
  const text = maskRegexLiterals(maskNonCode(code))
  const { openOf, wordBefore } = parenScan(text)
  /** Whether the statement at `at` is the body of an `if (…)`, a loop's header, `else` or `do`. */
  const conditional = (at: number): boolean => {
    let before = at - 1
    while (before >= 0 && /\s/.test(text[before]!)) before -= 1
    // A labelled statement leaves only its label: `done: break done`.
    if (text[before] === ':') return true
    if (text[before] === ')') {
      const open = openOf.get(before)
      return open !== undefined && CONDITION_HEADS.has(wordBefore(open - 1))
    }
    const word = wordBefore(before)
    // `x.else` is a property, not the keyword.
    const property = text[before - word.length] === '.'
    return (word === 'else' || word === 'do') && !property
  }
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (char === '(' || char === '[' || char === '{') depth += 1
    else if (char === ')' || char === ']' || char === '}') depth -= 1
    else if (/[A-Za-z_$]/.test(char) && !/[\w$]/.test(text[i - 1] ?? '')) {
      let end = i
      while (end < text.length && /[\w$]/.test(text[end]!)) end += 1
      const word = text.slice(i, end)
      if (
        depth === 0 &&
        LEAVING_WORDS.has(word) &&
        // A regular expression the masking missed: `if (x) /break/.test(s)`.
        text[i - 1] !== '/' &&
        !isPropertyName(text, i, end) &&
        !conditional(i)
      ) {
        return true
      }
      i = end - 1
    }
  }
  return false
}

/** A keyword used as a name: `it.return()`, `{ return: 1 }`. */
function isPropertyName(text: string, start: number, end: number): boolean {
  let before = start - 1
  while (before >= 0 && /\s/.test(text[before]!)) before -= 1
  let after = end
  while (after < text.length && /\s/.test(text[after]!)) after += 1
  return text[before] === '.' || text[after] === ':'
}

/** How deep if/else blocks are followed; deeper ones read as maybe running on. */
const MAX_CHAIN_DEPTH = 100

/** Statements that leave a function: nothing after one runs. */
const FUNCTION_LEAVING_WORDS = new Set(['return', 'throw'])

/**
 * Whether code, as a function's body, always leaves before its end: its last statement is a
 * `return` or `throw` of its own (not the body of a braceless `if`), or an `if … else if … else`
 * chain with a final `else` whose every block always leaves, read the same way. Anything else
 * (a loop, a `switch`, a `try`, a label) is read as maybe running on, which only keeps a fall-through
 * that cannot run, as does an if/else nested more than {@link MAX_CHAIN_DEPTH} deep. One pass to
 * blank strings, comments and regular expressions and match the brackets; each block is then
 * read at its own top level only, so nesting costs no more.
 */
export function alwaysLeaves(code: string): boolean {
  if (!/\b(?:return|throw)\b/.test(code)) return false
  const text = maskRegexLiterals(maskNonCode(code))
  const { openOf, wordBefore } = parenScan(text)
  const closeOf = new Map<number, number>()
  const openOfBrace = new Map<number, number>()
  const open: number[] = []
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (char === '(' || char === '[' || char === '{') open.push(i)
    else if ((char === ')' || char === ']' || char === '}') && open.length > 0) {
      const at = open.pop()!
      closeOf.set(at, i)
      if (char === '}') openOfBrace.set(i, at)
    }
  }
  const skipSpaceBack = (at: number, from: number): number => {
    while (at >= from && /\s/.test(text[at]!)) at -= 1
    return at
  }
  /** Whether the statement at `at` is the body of an `if (…)` or a loop's header, or after `else`/`do`. */
  const conditional = (at: number): boolean => {
    const before = skipSpaceBack(at - 1, 0)
    if (text[before] === ':') return true
    if (text[before] === ')') {
      const head = openOf.get(before)
      return head !== undefined && CONDITION_HEADS.has(wordBefore(head - 1))
    }
    const word = wordBefore(before)
    return (word === 'else' || word === 'do') && text[before - word.length] !== '.'
  }
  /** A `return` or `throw` of the block's own, outside the brackets it opens. */
  const leavesOwn = (from: number, to: number): boolean => {
    for (let i = from; i < to; i++) {
      const char = text[i]!
      if (char === '(' || char === '[' || char === '{') {
        const close = closeOf.get(i)
        if (close === undefined || close >= to) return false
        i = close
      } else if (/[A-Za-z_$]/.test(char) && !/[\w$]/.test(text[i - 1] ?? '')) {
        let end = i
        while (end < to && /[\w$]/.test(text[end]!)) end += 1
        const word = text.slice(i, end)
        if (
          FUNCTION_LEAVING_WORDS.has(word) &&
          text[i - 1] !== '/' &&
          !isPropertyName(text, i, end) &&
          !conditional(i)
        ) {
          return true
        }
        i = end - 1
      }
    }
    return false
  }
  /** Whether the block ends in an if/else chain, with a final `else`, whose every block leaves. */
  const chainLeaves = (from: number, to: number, depth: number): boolean => {
    let close = skipSpaceBack(to - 1, from)
    if (close < from || text[close] !== '}') return false
    const blocks: [number, number][] = []
    let finalElse = false
    for (;;) {
      const brace = openOfBrace.get(close)
      if (brace === undefined || brace < from) return false
      blocks.push([brace + 1, close])
      const before = skipSpaceBack(brace - 1, from)
      let previous: number
      if (text[before] === ')') {
        const paren = openOf.get(before)
        if (paren === undefined || wordBefore(paren - 1) !== 'if') return false
        const ifEnd = skipSpaceBack(paren - 1, from)
        previous = skipSpaceBack(ifEnd - 2, from)
        if (wordBefore(previous) !== 'else') {
          // The chain starts at this `if`. As the body of a loop or a braceless `if`, it may not run.
          if (conditional(ifEnd - 1)) return false
          break
        }
      } else if (blocks.length === 1 && wordBefore(before) === 'else') {
        finalElse = true
        previous = before
      } else {
        return false
      }
      close = skipSpaceBack(previous - 4, from)
      if (text[close] !== '}') return false
    }
    return finalElse && blocks.every(([start, end]) => leaves(start, end, depth))
  }
  const leaves = (from: number, to: number, depth: number): boolean =>
    leavesOwn(from, to) || (depth < MAX_CHAIN_DEPTH && chainLeaves(from, to, depth + 1))
  return leaves(0, text.length, 0)
}

/**
 * Inline steps whose `return` would cut something short. Inline code is
 * pasted into the generated body, so its `return` leaves the function it
 * lands in: the run, a loop's body or a parallel's path. It may return only
 * where nothing runs after it in that function — the last step of the run
 * (its value is the output), or the last of a parallel's path (the path's
 * value) — and never in a loop's body. In a Function the output it returns
 * replaces the values marked "Return this value", so it may not return when
 * any node is marked.
 */
export function inlineReturnProblems(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId'> & { kind?: string },
): ValidationError[] {
  const returning = ir.nodes.filter(
    (node: WorkflowNode) =>
      node.type === 'step' &&
      node.data.inline === true &&
      returnsFromBody(String(node.data.code ?? '')),
  )
  if (returning.length === 0) return []
  let sorted: WorkflowNode[]
  try {
    sorted = topologicalSort(ir as WorkflowIR)
  } catch (err) {
    // A cycle is reported by validation; nothing runs in order here.
    if (err instanceof GenerateInputError) return []
    throw err
  }
  const arms = containerArms(ir as WorkflowIR)
  const emitted = new Set(sorted.map((node) => node.id))
  const lastTopLevel = sorted.filter((node) => !arms.has(node.id)).at(-1)?.id
  const nodeById = new Map(ir.nodes.map((node) => [node.id, node]))
  /** Where a node goes on to, beside its own arms: its chain, a join, `then`. */
  const onward = new Map<string, string[]>()
  for (const edge of ir.edges) {
    const source = nodeById.get(edge.source)
    if (!source || isArmEdgeOf(source.type, edge.label)) continue
    const list = onward.get(edge.source)
    if (list) list.push(edge.target)
    else onward.set(edge.source, [edge.target])
  }
  /**
   * What `id`'s return ends with nothing left to run in it: the run, a
   * parallel's path, or `null` when something would still run after it.
   */
  const endsItsFunction = (id: string): 'run' | 'path' | null => {
    let current = id
    for (;;) {
      const block = arms.get(current)
      if (!block) return current === lastTopLevel ? 'run' : null
      const owner = nodeById.get(block.owner)!
      const next = onward.get(current) ?? []
      // A parallel's path is a function of its own: a join after it runs
      // after the whole parallel, not after this return.
      if (owner.type === 'parallel') {
        const continues = next.some((target) => {
          const at = arms.get(target)
          return at?.owner === block.owner && at.arm === block.arm
        })
        return continues ? null : 'path'
      }
      if (owner.type === 'loop') return null
      // A branch, wait or try/catch: a plain block, so whatever follows
      // the container follows this return too.
      if (next.length > 0) return null
      current = owner.id
    }
  }
  const exportsValues = ir.kind === 'script' && exportPlan(ir).size > 0
  return returning
    .filter((node) => emitted.has(node.id))
    .flatMap((node) => {
      const path = `nodes.${node.id}.data.code`
      const ends = endsItsFunction(node.id)
      if (ends === null) {
        return [
          {
            path,
            nodeId: node.id,
            message: `Inline step "${node.name}" returns while more is still to run: the \`return\` ends the run (or the loop or parallel path it is in) there and skips the rest. Remove the \`return\`, or make it a module step.`,
          },
        ]
      }
      if (exportsValues && ends === 'run') {
        return [
          {
            path,
            nodeId: node.id,
            message: `Inline step "${node.name}" returns the Function's response, so the values marked "Return this value" would not be sent. Remove the \`return\`, or turn those switches off.`,
          },
        ]
      }
      return []
    })
}

const LOOP_JUMP_RE = /(?<![\w$.])(?:break|continue)(?![\w$])/

/**
 * Whether inline code can run in a callback of its own and hand back the
 * names it declares, as the code it was pasted into: no `return` from the
 * run, no `break` or `continue` (which may act on a loop around the step),
 * no `var` inside a bracket, which the code after the step could read, and
 * brackets that balance, so none closes the callback (pasted, such code
 * stays the syntax error it is).
 * One pass over the code with strings, comments and regular expressions blanked.
 */
export function runsInOwnScope(code: string): boolean {
  if (returnsFromBody(code)) return false
  const masked = maskRegexLiterals(maskNonCode(code))
  if (LOOP_JUMP_RE.test(masked)) return false
  let depth = 0
  for (let i = 0; i < masked.length; i++) {
    const char = masked[i]!
    if (char === '{' || char === '(' || char === '[') depth += 1
    else if (char === '}' || char === ')' || char === ']') {
      // A bracket closed that the code didn't open would close the callback.
      if (depth === 0) return false
      depth -= 1
    } else if (
      depth > 0 &&
      char === 'v' &&
      masked.startsWith('var', i) &&
      !/[\w$.]/.test(masked[i - 1] ?? '') &&
      !/[\w$]/.test(masked[i + 3] ?? '')
    ) {
      return false
    }
  }
  return depth === 0
}
