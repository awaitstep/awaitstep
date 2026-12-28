import { isBuiltinNodeType } from '../types.js'
import { visitJsonStrings } from './json-fields.js'
import { isExpressionMap, textFieldsOf } from './text-fields.js'

/** A `${…}` in text, its braces balanced. */
export interface DollarSpan {
  /** What is between the braces. */
  content: string
  start: number
  end: number
}

/** Every `${…}` in text, in order. One with no `}` after it ends the scan (`closed` false). */
export function scanDollarBraces(text: string): { spans: DollarSpan[]; closed: boolean } {
  const spans: DollarSpan[] = []
  const closingBrace = braceCloser(text)
  let start = text.indexOf('${')
  while (start !== -1) {
    const end = closingBrace(start + 2)
    if (end === -1) return { spans, closed: false }
    spans.push({ content: text.slice(start + 2, end), start, end: end + 1 })
    start = text.indexOf('${', end + 1)
  }
  return { spans, closed: true }
}

/**
 * Finds the brace that closes one opened before `from`. A brace in quotes doesn't count. Where that
 * finds none, a quote was no string's (`/"/g`, a comment's `it's`): then every brace counts, from
 * there to the end of the text, so that text is read a fixed number of times. Where that finds none
 * either, it is the last brace. So code is never read as unclosed because of what is in it.
 */
function braceCloser(text: string): (from: number) => number {
  let quotes = true
  return (from) => {
    const quoted = quotes ? balancedBrace(text, from, true) : -1
    if (quoted !== -1) return quoted
    quotes = false
    const plain = balancedBrace(text, from, false)
    if (plain !== -1) return plain
    const last = text.lastIndexOf('}')
    return last >= from ? last : -1
  }
}

function balancedBrace(text: string, from: number, quotes: boolean): number {
  let depth = 0
  for (let at = from; at < text.length; at++) {
    const char = text[at]!
    if (quotes && (char === '"' || char === "'")) {
      const quote = closingQuote(text, at)
      if (quote === -1) return -1
      at = quote
    } else if (char === '{') depth++
    else if (char === '}' && depth-- === 0) return at
  }
  return -1
}

function closingQuote(text: string, open: number): number {
  for (let at = open + 1; at < text.length; at++) {
    if (text[at] === '\\') at++
    else if (text[at] === text[open]) return at
  }
  return -1
}

/**
 * Code a field once ran, as it is kept there: `{{${btoa(env.KEY)}}}`. It is what the author wrote,
 * between braces no expression or other template language has around it, so the check knows it
 * whatever the code is.
 */
export function codeInBraces(code: string): string {
  return `${CODE_IN_BRACES}${code}}}}`
}

const CODE_IN_BRACES = '{{${'

/** The first piece of code kept in text by `codeInBraces`: `raw` with its braces, `code` as it was typed. */
export function findCodeInBraces(
  text: string,
): { raw: string; code: string; start: number } | undefined {
  const start = text.indexOf(CODE_IN_BRACES)
  if (start === -1) return undefined
  const close = braceCloser(text)(start + CODE_IN_BRACES.length)
  const end = close === -1 ? text.length : close + 1
  const raw = text.slice(start, text.startsWith('}}', end) ? end + 2 : end)
  return { raw, code: text.slice(start + 2, end), start }
}

/**
 * What to say of a node with a `${…}` typed in its text fields: undefined for
 * one with none. It is sent as it is, which may be meant (a prompt, a shell
 * line) or may be an expression written the way code writes one. The first is
 * named and the other fields counted, so the text stays short whatever the
 * node holds. `expressionFor` gives the `{{…}}` that reads the same where the
 * node runs (`runNamesOf`).
 */
export function typedDollarNotice(
  type: string,
  data: Readonly<Record<string, unknown>>,
  expressionFor: (code: string) => string | undefined = () => undefined,
): string | undefined {
  const template = !isBuiltinNodeType(type)
  let first: { field: string; typed: string } | undefined
  let others = 0
  for (const [field, value] of Object.entries(data)) {
    // Everything a registry or custom node is given reaches it as a value, its own code aside.
    if (template && field === 'code') continue
    const isText =
      template || textFieldsOf(type)?.fields.has(field) || isExpressionMap(type, field, value)
    if (!isText) continue
    let typed: string | undefined
    const look = (text: string) => (typed ??= typedDollar(text))
    if (typeof value === 'string') look(value)
    else if (value !== null && typeof value === 'object') {
      visitJsonStrings(value, (text, _path, isKey) => void (isKey || look(text)))
    }
    if (typed === undefined) continue
    if (first) others++
    else first = { field, typed }
  }
  if (!first) return undefined
  const expression = expressionFor(first.typed.slice(2, -1).trim())
  const instead = expression && expression.length <= MAX_SHOWN ? expression : '…'
  const more =
    others === 0 ? '' : ` ${others} more ${others === 1 ? 'setting has' : 'settings have'} one too.`
  return `“${cut(first.typed)}” in “${cut(first.field)}” is sent as typed. To insert a value, write {{${instead}}}.${more}`
}

const MAX_SHOWN = 40
const cut = (text: string) => (text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN)}…` : text)

/**
 * The first `${…}` in text. One that opens a `{{…}}` (`${{price}}`) is a dollar sign and a value,
 * and one in a `{{…}}` is code the check refuses.
 */
function typedDollar(text: string): string | undefined {
  if (!text.includes('${')) return undefined
  const span = scanDollarBraces(text).spans.find(
    ({ content, start }) => !content.startsWith('{') && !text.startsWith('{{', start - 2),
  )
  return span && text.slice(span.start, span.end)
}
