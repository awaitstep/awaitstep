/**
 * Reading a step's code without parsing it: one linear pass that blanks what
 * is not code (`maskNonCode`), and small scanners over the result. Nothing here backtracks,
 * so a pathological input costs its length and no more.
 */

import {
  identifierAt,
  isWordChar,
  maskNonCode,
  matchingBracket,
  skipWhitespace,
} from '@awaitstep/ir'

const EXPORT_DEFAULT_RE = /\bexport\s+default\b/

/** These live in `@awaitstep/ir`, which reads code too; kept here for the scanners below. */
export { identifierAt, isWordChar, maskNonCode, matchingBracket, skipWhitespace }

/**
 * Whether generated `code` declares `name` with `const` or `let` at the start
 * of a line. Only spaces and tabs may come before the keyword: a pattern whose
 * leading whitespace could also take newlines scans quadratically through a
 * long run of them in user text a generator emits raw (a Call Workflow's input).
 */
export function declaresBinding(code: string, name: string): boolean {
  const escaped = name.replace(/\$/g, '\\$')
  return new RegExp(`^[ \\t]*(?:let|const)[ \\t]+${escaped}(?![\\w$])`, 'm').test(code)
}

/** Whether `word` sits at `at` as a whole word. */
export function wordAt(text: string, at: number, word: string): boolean {
  return (
    text.startsWith(word, at) && !isWordChar(text[at - 1]) && !isWordChar(text[at + word.length])
  )
}

/** Every identifier-shaped word in `text`, once. */
export function identifierWords(text: string): Set<string> {
  return new Set(text.match(/[A-Za-z_$][\w$]*/g) ?? [])
}

/** The default-exported function declaration's header, as offsets into the (masked) text. */
export interface DefaultFunctionHeader {
  /** Where `export` starts. */
  start: number
  /** The declared name, or null for `export default function (`. */
  name: string | null
  nameStart: number
  nameEnd: number
  /** The `(` opening the parameter list. */
  paramsOpen: number
}

/**
 * `export default [async] function [*] [name] (` read by hand, so a long run
 * of whitespace costs its length: null when the default export is not a
 * function declaration (an arrow, an identifier) or absent.
 */
export function defaultFunctionHeader(masked: string): DefaultFunctionHeader | null {
  const match = EXPORT_DEFAULT_RE.exec(masked)
  if (!match) return null
  let i = skipWhitespace(masked, match.index + match[0].length)
  if (wordAt(masked, i, 'async')) i = skipWhitespace(masked, i + 5)
  if (!wordAt(masked, i, 'function')) return null
  i = skipWhitespace(masked, i + 8)
  if (masked[i] === '*') i = skipWhitespace(masked, i + 1)
  const nameStart = i
  const name = identifierAt(masked, i)
  const nameEnd = nameStart + name.length
  i = skipWhitespace(masked, nameEnd)
  if (masked[i] !== '(') return null
  return { start: match.index, name: name || null, nameStart, nameEnd, paramsOpen: i }
}

/**
 * Where brackets (`{`, `(`, `[`) nest deepest in `code`, outside comments
 * and strings: the offset of the first bracket reaching that depth, and the
 * depth. One linear pass. Regex literals aren't recognised, so a bracket or
 * quote in one can skew the count: use it to point at a likely spot, never
 * to judge code.
 */
export function deepestBracket(code: string): { offset: number; depth: number } {
  const masked = maskNonCode(code)
  let depth = 0
  let deepest = { offset: -1, depth: 0 }
  for (let i = 0; i < masked.length; i++) {
    const char = masked[i]
    if (char === '{' || char === '(' || char === '[') {
      depth++
      if (depth > deepest.depth) deepest = { offset: i, depth }
    } else if ((char === '}' || char === ')' || char === ']') && depth > 0) {
      depth--
    }
  }
  return deepest
}

/**
 * Whether `text` has `name` as a whole identifier: not inside a longer one.
 * An identifier may hold `$`, which `\\b` does not bound and which a pattern
 * would read as an anchor, so this scans instead of matching a pattern.
 */
export function mentionsIdentifier(text: string, name: string): boolean {
  if (name === '') return false
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    if (!isWordChar(text[at - 1]) && !isWordChar(text[at + name.length])) return true
  }
  return false
}
