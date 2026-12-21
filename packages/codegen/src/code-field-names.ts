import { JS_RESERVED_WORDS } from '@awaitstep/ir'
import { maskNonCode } from './code-text.js'
import { maskRegexLiterals } from './inline-declarations.js'

/** A bare name an expression reads, and where it starts in the text. */
export interface NameRead {
  name: string
  at: number
}

/** An ASCII name; one touching a non-ASCII letter (`café`) is not read at all. */
const IDENTIFIER_RE = /(?<![\w$\u0080-\uffff])[A-Za-z_$][\w$]*(?![\w$\u0080-\uffff])/g
/** Type arguments of a generic call, `f<Order>(…)`. */
const TYPE_ARGUMENTS_RE = /(?<=[\w$])<[\w$.,\s[\]|&]*>(?=\s*\()/g
/** What may stand between two names of one type: `A.B`, `A<B>`, `A[]`, `A | B`, `{ a: B }`. */
const TYPE_GAP_RE = /^[\s.<>[\]|&,{}:;?]*$/

/**
 * Words that are never a value's name where they stand: reserved words, and
 * the contextual ones a condition may hold (`async`, `of`, `as`) or a type
 * (`string`, `keyof`).
 */
const NOT_A_NAME: ReadonlySet<string> = new Set([
  ...JS_RESERVED_WORDS,
  'as',
  'async',
  'await',
  'of',
  'get',
  'set',
  'from',
  'satisfies',
  'keyof',
  'infer',
  'is',
  'asserts',
  'readonly',
  'unique',
  'type',
  'any',
  'unknown',
  'never',
  'string',
  'number',
  'boolean',
  'object',
  'symbol',
  'bigint',
  'undefined',
  'arguments',
])

/**
 * The bare names an expression (a condition, a loop's collection) reads from
 * the code around it. One pass over the text with strings, comments and
 * regular expressions blanked; no parser. What it can't tell apart it leaves
 * out, so a name listed is one the expression reads: a property (`a.b`), an
 * object key (`{ b: 1 }`), a type (`x as Order`), a `typeof` operand, a
 * function called after a comma (it could be a method, `{ m() {} }`), and
 * every name the expression declares itself (an arrow's or a function's
 * parameters, a `const` inside it), wherever it is used, are not.
 */
export function bareNamesRead(expression: string): NameRead[] {
  const text = blankTemplates(maskRegexLiterals(maskNonCode(expression))).replace(
    TYPE_ARGUMENTS_RE,
    blank,
  )
  const declared = declaredNames(text)
  // Too tangled to read in the time a check may take: say nothing about it.
  if (declared === null) return []
  const reads: NameRead[] = []
  let typeEnd = -1
  let previousWord = ''
  let previousEnd = 0
  for (const match of text.matchAll(IDENTIFIER_RE)) {
    const name = match[0]
    const at = match.index!
    const before = lastCodeChar(text, at)
    const word = previousWord
    const wordEnd = previousEnd
    previousWord = name
    previousEnd = at + name.length
    if (typeEnd !== -1) {
      // Names of the type after an `as`, until something else comes between two of them.
      if (TYPE_GAP_RE.test(text.slice(typeEnd, at))) {
        typeEnd = at + name.length
        continue
      }
      typeEnd = -1
    }
    if (name === 'as' || name === 'satisfies') {
      typeEnd = at + name.length
      continue
    }
    if (NOT_A_NAME.has(name) || declared.has(name) || word === 'typeof') continue
    // A template literal's `${`, whose text is blanked around it.
    if (name === '$' && text[at + 1] === '{') continue
    // A regular expression's flags (`/x/i`): its pattern is blanked up to them.
    if (expression[at - 1] === '/' && text[at - 1] !== '/') continue
    // A method, getter or class field's name: `{ get n() {} }`, `static x = 1`.
    if (MEMBER_PREFIXES.has(word) && /^[\s*]+$/.test(text.slice(wordEnd, at))) continue
    if (isProperty(text, at)) continue
    const after = text[skipSpace(text, at + name.length)]
    if (after === ':' && (before === '{' || before === ',' || before === ';' || before === '}')) {
      continue
    }
    if (after === '(' && (before === '{' || before === ',')) continue
    reads.push({ name, at })
  }
  return reads
}

/** Words before a member's name in an object or a class. */
const MEMBER_PREFIXES: ReadonlySet<string> = new Set(['get', 'set', 'async', 'static'])

/**
 * `text` with each `{{ … }}` template expression blanked (one with no `}`
 * before its `}}`): the expression check reads those, not this one. One pass,
 * with where the next `}` is known for every position.
 */
function blankTemplates(text: string): string {
  if (!text.includes('{{')) return text
  const nextClose = new Int32Array(text.length + 1).fill(-1)
  for (let i = text.length - 1; i >= 0; i--) {
    nextClose[i] = text[i] === '}' ? i : nextClose[i + 1]!
  }
  let out = ''
  let copied = 0
  let from = text.indexOf('{{')
  while (from !== -1) {
    const close = nextClose[from + 2]!
    if (close !== -1 && text[close + 1] === '}') {
      out += text.slice(copied, from) + blank(text.slice(from, close + 2))
      copied = close + 2
      from = text.indexOf('{{', copied)
    } else {
      from = text.indexOf('{{', from + 1)
    }
  }
  return out + text.slice(copied)
}

function blank(match: string): string {
  return match.replace(/[^\n]/g, ' ')
}

function skipSpace(text: string, from: number): number {
  let at = from
  while (at < text.length && /\s/.test(text[at]!)) at++
  return at
}

/** The last character before `at` that isn't whitespace, or '' at the start. */
function lastCodeChar(text: string, at: number): string {
  const i = lastCodeIndex(text, at)
  return i >= 0 ? text[i]! : ''
}

/** Where the last character before `at` that isn't whitespace is, or -1. */
function lastCodeIndex(text: string, at: number): number {
  let i = at - 1
  while (i >= 0 && /\s/.test(text[i]!)) i--
  return i
}

/** A name after `.` or `?.`, but not after a spread `...`. */
function isProperty(text: string, at: number): boolean {
  let i = at - 1
  while (i >= 0 && /\s/.test(text[i]!)) i--
  if (text[i] !== '.') return false
  return !(text[i - 1] === '.' && text[i - 2] === '.')
}

const DECLARATION_RE = /(?<![\w$.])(const|let|var|function|class|catch)(?![\w$])/g
const ARROW_RE = /=>/g
const DECLARATION_END_RE = /=(?!=)|;|\bof\b|\bin\b/g
/** How far back an arrow's return type is looked for: a type is short, and the text may not be. */
const RETURN_TYPE_LOOKBACK = 200

/**
 * Every name the expression declares somewhere in it, read generously: all
 * the names in an arrow's or a function's parameter list (types and defaults
 * included), in a `catch (…)`, and in a `const`/`let`/`var` pattern up to its
 * `=`. A name too many only makes the check say less. `null` when reading the
 * lists would take more than a few passes over the text (lists nested in
 * lists, declarations with no end): the expression is then not checked.
 */
function declaredNames(text: string): Set<string> | null {
  const declared = new Set<string>()
  const { opens, closes } = bracketPairs(text)
  const ends = positions(text, DECLARATION_END_RE)
  const parens = positions(text, /\(/g)
  const braces = positions(text, /\{/g)
  let budget = text.length * DECLARATION_PASSES + 1_000
  const addNames = (from: number, to: number): boolean => {
    budget -= to - from
    if (budget < 0) return false
    for (const match of text.slice(from, to).matchAll(IDENTIFIER_RE)) declared.add(match[0])
    return true
  }
  for (const match of text.matchAll(ARROW_RE)) {
    let i = match.index! - 1
    while (i >= 0 && /\s/.test(text[i]!)) i--
    // `(a: A): B =>`: step back over a return type to its parameter list.
    if (text[i] !== ')' && /[\w$>\]]/.test(text[i] ?? '')) {
      const from = Math.max(0, i - RETURN_TYPE_LOOKBACK)
      const found = text.slice(from, i + 1).lastIndexOf(':')
      const colon = found === -1 ? -1 : from + found
      const close = colon === -1 ? -1 : lastCodeIndex(text, colon)
      if (
        close >= 0 &&
        text[close] === ')' &&
        /^[\s\w$.<>[\]|&,]*$/.test(text.slice(colon + 1, i + 1))
      ) {
        // The return type's names are types, not reads.
        if (!addNames(colon + 1, i + 1)) return null
        i = close
      }
    }
    if (text[i] === ')') {
      const open = opens.get(i)
      if (open !== undefined && !addNames(open, i)) return null
    } else {
      let start = i
      while (start >= 0 && /[\w$]/.test(text[start]!)) start--
      if (!addNames(start + 1, i + 1)) return null
    }
  }
  for (const match of text.matchAll(DECLARATION_RE)) {
    const from = match.index! + match[0].length
    if (match[0] === 'const' || match[0] === 'let' || match[0] === 'var') {
      if (!addNames(from, firstAtOrAfter(ends, from) ?? text.length)) return null
      continue
    }
    // `function name(…)`, `class Name`, `catch (…)`: the name, and the parameters.
    if (match[0] === 'class') {
      if (!addNames(from, firstAtOrAfter(braces, from) ?? text.length)) return null
      continue
    }
    const paren = firstAtOrAfter(parens, from)
    if (paren === undefined) continue
    if (!addNames(from, closes.get(paren) ?? text.length)) return null
  }
  return declared
}

/** How many times over its own length the declaration lists of an expression may be read. */
const DECLARATION_PASSES = 4

/** Where each match of `re` starts, in order. */
function positions(text: string, re: RegExp): number[] {
  return [...text.matchAll(re)].map((match) => match.index!)
}

/** The first of the sorted `list` at or after `from`. */
function firstAtOrAfter(list: number[], from: number): number | undefined {
  let low = 0
  let high = list.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (list[middle]! < from) low = middle + 1
    else high = middle
  }
  return list[low]
}

/** Each closing bracket's opening one, and each opening one's closing one, by position. */
function bracketPairs(text: string): { opens: Map<number, number>; closes: Map<number, number> } {
  const opens = new Map<number, number>()
  const closes = new Map<number, number>()
  const stack: number[] = []
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '(' || char === '[' || char === '{') stack.push(i)
    else if (char === ')' || char === ']' || char === '}') {
      const open = stack.pop()
      if (open === undefined) continue
      opens.set(i, open)
      closes.set(open, i)
    }
  }
  return { opens, closes }
}
