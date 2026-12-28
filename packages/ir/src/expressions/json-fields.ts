import { configFields, type ConfigSchemaSource } from '../field-visibility.js'
import { scanExpressions, type ExpressionSpan } from './parse.js'

/** Levels of lists and objects a field's value is read through; expressions deeper are refused. */
export const MAX_JSON_DEPTH = 100

/** The fields a node's schema declares as JSON. */
export function jsonFieldsOf(source: ConfigSchemaSource): Set<string> {
  return new Set(
    Object.entries(configFields(source))
      .filter(([, field]) => field.type === 'json')
      .map(([id]) => id),
  )
}

/** Where a string sits in a field's saved value: object keys and list indexes, outermost first. */
export type JsonPath = readonly (string | number)[]

/**
 * Visits every string in a saved list or object, at any depth: its values, and
 * the keys of its objects (`isKey`). Returns false when the value nests past
 * {@link MAX_JSON_DEPTH}, where the visit stops.
 */
export function visitJsonStrings(
  value: object,
  visit: (text: string, path: JsonPath, isKey: boolean) => void,
): boolean {
  let whole = true
  const walk = (item: unknown, path: JsonPath): void => {
    if (typeof item === 'string') return visit(item, path, false)
    if (item === null || typeof item !== 'object') return
    if (path.length >= MAX_JSON_DEPTH) {
      whole = false
      return
    }
    if (Array.isArray(item)) return item.forEach((entry, index) => walk(entry, [...path, index]))
    for (const [key, entry] of Object.entries(item)) {
      visit(key, path, true)
      walk(entry, [...path, key])
    }
  }
  walk(value, [])
  return whole
}

/** A string or a value in JSON text that holds expressions, in the order they are written. */
export class JsonExpression {
  constructor(
    /** The text around the expressions, and the expressions. */
    readonly parts: readonly (string | ExpressionSpan)[],
    /** Written inside quotes (`"{{x}}"`): text. Without them, the expression is the value itself. */
    readonly quoted: boolean,
  ) {}
}

export type JsonTextReading =
  /** `escaped`: the expressions whose own quotes the JSON escapes, which a scan of the text misses. */
  | { ok: true; value: unknown; escaped: ExpressionSpan[] }
  /** `at` is the expression to point at: the one in a key, else the text's first. */
  | { ok: false; reason: 'invalid' | 'key' | 'depth'; at: ExpressionSpan }

// Private-use characters stand for an expression while the text around it is parsed.
const MARK = /\uE000(\d+)\uE001/g

/**
 * Reads JSON text that holds expressions, without putting any value in it:
 * each expression is set aside, the rest is parsed, and the strings that held
 * one come back as a {@link JsonExpression}. Undefined when there is nothing
 * to read that way: text with no expression, one that is a single expression,
 * and text that isn't a JSON list, object or string (`doc-{{x.id}}`).
 *
 * An expression with quotes of its own is read both as typed (`"{{x ?? "none"}}"`)
 * and as a program writes it (`"{{x ?? \"none\"}}"`).
 */
export function readJsonText(text: string): JsonTextReading | undefined {
  if (!text.includes('{{')) return undefined
  const spans = scanExpressions(text)
  const first = text.length - text.trimStart().length
  if (spans[0]?.start === first || !/["[{]/.test(text[first] ?? '')) return undefined

  let marked = ''
  let inString = false
  let cursor = 0
  const unquoted = new Set<number>()
  const copy = (end: number) => {
    for (let i = cursor; i < end; i++) {
      if (text[i] === '"') inString = !inString
      else if (inString && text[i] === '\\') i++
    }
    marked += text.slice(cursor, end)
  }
  spans.forEach((span, index) => {
    copy(span.start)
    marked += inString ? `\uE000${index}\uE001` : `"\uE000${index}\uE001"`
    if (!inString) unquoted.add(index)
    cursor = span.end
  })
  copy(text.length)

  let parsed: unknown
  try {
    parsed = JSON.parse(marked)
  } catch {
    const at = firstExpression(text)
    return at && { ok: false, reason: 'invalid', at }
  }

  const escaped: ExpressionSpan[] = []
  const spansIn = (value: string) =>
    [...value.matchAll(MARK)].filter((match) => spans[Number(match[1])] !== undefined)
  const withExpressions = (value: string): string | JsonExpression => {
    const marks = spansIn(value)
    const parts: (string | ExpressionSpan)[] = []
    const addText = (part: string) => {
      let at = 0
      for (const span of scanExpressions(part)) {
        if (span.start > at) parts.push(part.slice(at, span.start))
        parts.push(span)
        escaped.push(span)
        at = span.end
      }
      if (at < part.length) parts.push(part.slice(at))
    }
    let at = 0
    for (const mark of marks) {
      addText(value.slice(at, mark.index))
      parts.push(spans[Number(mark[1])]!)
      at = mark.index + mark[0].length
    }
    addText(value.slice(at))
    if (parts.every((part) => typeof part === 'string')) return value
    return new JsonExpression(parts, marks.length === 0 || !unquoted.has(Number(marks[0]![1])))
  }
  let problem: JsonTextReading | undefined
  let tooDeep = false
  const read = (value: unknown, depth: number): unknown => {
    if (problem || tooDeep) return null
    if (typeof value === 'string') return withExpressions(value)
    if (value === null || typeof value !== 'object') return value
    if (depth >= MAX_JSON_DEPTH) {
      tooDeep = true
      return null
    }
    if (Array.isArray(value)) return value.map((entry) => read(entry, depth + 1))
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => {
        const mark = spansIn(key)[0]
        const at = mark ? spans[Number(mark[1])] : scanExpressions(key)[0]
        if (at) problem ??= { ok: false, reason: 'key', at }
        return [key, read(entry, depth + 1)]
      }),
    )
  }
  const value = read(parsed, 0)
  if (problem) return problem
  if (tooDeep) {
    const at = firstExpression(text)
    return at && { ok: false, reason: 'depth', at }
  }
  return spans.length + escaped.length === 0 ? undefined : { ok: true, value, escaped }
}

/** The first expression in text that couldn't be read, its quotes escaped or not. */
function firstExpression(text: string): ExpressionSpan | undefined {
  return scanExpressions(text)[0] ?? scanExpressions(text.replaceAll('\\"', '"'))[0]
}

/** Why an expression in a JSON field can't be filled in, as a person reads it. */
export function jsonProblemMessage(
  reason: 'invalid' | 'key' | 'depth',
  expression: string,
): string {
  switch (reason) {
    case 'invalid':
      return 'This isn’t valid JSON. Put each {{…}} inside quotes, or where a whole value goes.'
    case 'key':
      return `“${expression}” is in a key. An expression can only fill in a value.`
    case 'depth':
      return `This is nested too deeply (${MAX_JSON_DEPTH} levels at most).`
  }
}

/**
 * Where an expression from a {@link JsonTextReading} stands in the text, and how it is written
 * there: with its quotes escaped, when the JSON escapes them.
 */
export function expressionInText(
  text: string,
  span: ExpressionSpan,
): { expression: string; start: number } {
  if (text.startsWith(span.raw, span.start)) return { expression: span.raw, start: span.start }
  const written = JSON.stringify(span.raw).slice(1, -1)
  const start = text.indexOf(written)
  return start === -1 ? { expression: span.raw, start: 0 } : { expression: written, start }
}
