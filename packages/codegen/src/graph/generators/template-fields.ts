import {
  compileExpression,
  configFields,
  hiddenFields,
  JsonExpression,
  jsonFieldsOf,
  jsonProblemMessage,
  MAX_JSON_DEPTH,
  readJsonText,
  scanExpressions,
} from '@awaitstep/ir'
import type {
  ConfigSchema,
  ExpressionNameResolver,
  ExpressionSpan,
  WorkflowNode,
} from '@awaitstep/ir'
import { GenerateInputError } from '../internal.js'
import { compileFieldExpressions, compileTextParts, FieldExpression, objectKey } from './custom.js'
import { JSON_TEXT, JSON_TOKEN, JSON_VALUE } from './json-value-helpers.js'

/**
 * A registry or custom node's fields with their `{{…}}` expressions compiled.
 *
 * Text is a template string, or the value itself when it is one expression. A
 * JSON field is read before it is compiled, so a value only ever lands in the
 * place its expression has: it can't end a string, or add a key or an entry.
 * A field saved as JSON text still reaches the template as text, and one saved
 * as a list or an object as that.
 */
export function resolveTemplateFields(
  node: WorkflowNode,
  refFor: ExpressionNameResolver,
  configSchema?: ConfigSchema,
): Record<string, unknown> {
  const declared = configFields(configSchema)
  const jsonFields = jsonFieldsOf(configSchema)
  const hidden = hiddenFields(configSchema, node.data)
  const resolved: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node.data)) {
    // The same key the field is handed over by (`customParamsEntries`).
    const field = Object.hasOwn(declared, key) ? key : key.replace(/^input_/, '')
    if (typeof value === 'string') {
      // Without a schema nothing says which fields are JSON: text that reads as JSON is taken as it.
      const isJson = configSchema ? jsonFields.has(field) && !hidden.has(field) : undefined
      resolved[key] =
        (isJson !== false && compileJsonText(value, refFor, isJson === true, node)) ||
        compileFieldExpressions(value, refFor)
    } else if (Array.isArray(value)) {
      resolved[key] = value.map((item) => savedListItem(item, refFor))
    } else {
      resolved[key] = savedValue(value, refFor, 0)
    }
  }
  return resolved
}

function compileJsonText(
  text: string,
  refFor: ExpressionNameResolver,
  isJson: boolean,
  node: WorkflowNode,
): FieldExpression | undefined {
  const reading = readJsonText(text)
  if (!reading) return undefined
  if (reading.ok) {
    return new FieldExpression(`${JSON_TEXT}(${jsonCode(reading.value, refFor)})`)
  }
  if (!isJson) return undefined
  throw new GenerateInputError(
    `Node "${node.name}": ${jsonProblemMessage(reading.reason, reading.at.raw)}`,
    'node',
    { nodeId: node.id },
  )
}

/** JSON read from text, as code: its own strings stay text, whatever they look like. */
function jsonCode(value: unknown, refFor: ExpressionNameResolver): string {
  if (value instanceof JsonExpression) {
    const [first] = value.parts
    if (!value.quoted && typeof first === 'object') {
      return `${JSON_TOKEN}(${compileExpression(first.ast, refFor)})`
    }
    return compileTextParts(value.parts, refFor)
  }
  if (Array.isArray(value)) return `[${value.map((item) => jsonCode(item, refFor)).join(', ')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).map(
      ([key, item]) => `${objectKey(key)}: ${jsonCode(item, refFor)}`,
    )
    return `{ ${entries.join(', ')} }`
  }
  return JSON.stringify(value)
}

/**
 * An entry of a saved list, or a value directly in an object in one: one
 * expression is its value, whatever that is. A missing one is null, since a
 * key left out can change what the object asks for (a filter with nothing to
 * match).
 */
function savedListItem(item: unknown, refFor: ExpressionNameResolver): unknown {
  if (typeof item === 'string') return valueOrNull(item, refFor)
  if (item === null || typeof item !== 'object' || Array.isArray(item)) {
    return savedValue(item, refFor, 1)
  }
  return mapEntries(item, (value) =>
    typeof value === 'string' ? valueOrNull(value, refFor) : savedValue(value, refFor, 2),
  )
}

function valueOrNull(value: string, refFor: ExpressionNameResolver): string | FieldExpression {
  const code = compileFieldExpressions(value, refFor)
  const only = oneExpression(value)
  return code instanceof FieldExpression && only && !only.ast.fallback
    ? new FieldExpression(`${code.code} ?? null`)
    : code
}

/**
 * A value anywhere else in a saved list or object. The canvas can only save an
 * expression inside quotes, so one on its own keeps a number or true/false as
 * it is; a list or an object goes in as JSON text, so whoever sent it can't
 * put an operator where the author wrote a value.
 */
function savedValue(value: unknown, refFor: ExpressionNameResolver, depth: number): unknown {
  if (typeof value === 'string') {
    const code = compileFieldExpressions(value, refFor)
    return code instanceof FieldExpression && oneExpression(value)
      ? new FieldExpression(`${JSON_VALUE}(${code.code})`)
      : code
  }
  // Past this the expression check has already refused it.
  if (value === null || typeof value !== 'object' || depth >= MAX_JSON_DEPTH) return value
  if (Array.isArray(value)) return value.map((item) => savedValue(item, refFor, depth + 1))
  return mapEntries(value, (item) => savedValue(item, refFor, depth + 1))
}

function mapEntries(value: object, map: (item: unknown) => unknown): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, map(item)]))
}

/** The expression a string is, when it is that alone. */
function oneExpression(value: string): ExpressionSpan | undefined {
  const [first] = scanExpressions(value)
  return first?.raw === value.trim() ? first : undefined
}
