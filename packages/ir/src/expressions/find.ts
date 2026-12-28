import type { WorkflowNode } from '../types.js'
import type { ExpressionSpan } from './parse.js'
import { scanExpressions } from './parse.js'
import { isExpressionMap } from './text-fields.js'
import { readJsonText, visitJsonStrings, type JsonPath } from './json-fields.js'
import { isBuiltinNodeType } from '../types.js'

export interface FoundExpression extends ExpressionSpan {
  /** data key holding the string the expression was found in. */
  dataKey: string
  /** For strings inside array-of-object fields (e.g. branch arms): the element index and key. */
  arrayIndex?: number
  arrayKey?: string
  /** For a value in a built-in text or value map (an HTTP header, a call's input): its key. */
  objectKey?: string
  /** For a string inside a registry or custom node's saved list or object: where it sits. */
  path?: JsonPath
}

/**
 * Finds every expression in a node's `data`, walking top-level strings, one
 * level of array-of-objects/strings, and the string values of a built-in text
 * map (`BUILTIN_TEXT_FIELDS`: HTTP headers and query params) or value map
 * (`BUILTIN_VALUE_MAPS`: a call's inputs). A registry or custom node's lists
 * and objects are walked at any depth. This is the exact surface codegen
 * resolves (see resolveNodeExpressions), so what this finds is what runs.
 */
export function findExpressions(node: WorkflowNode): FoundExpression[] {
  const found: FoundExpression[] = []
  const template = !isBuiltinNodeType(node.type)
  for (const [key, value] of Object.entries(node.data)) {
    if (typeof value === 'string') {
      for (const span of scanExpressions(value)) found.push({ ...span, dataKey: key })
      const reading = template ? readJsonText(value) : undefined
      if (reading?.ok) for (const span of reading.escaped) found.push({ ...span, dataKey: key })
    } else if (template) {
      if (value === null || typeof value !== 'object') continue
      visitJsonStrings(value, (text, path, isKey) => {
        if (isKey) return
        for (const span of scanExpressions(text)) found.push({ ...span, dataKey: key, path })
      })
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (typeof item === 'string') {
          for (const span of scanExpressions(item)) {
            found.push({ ...span, dataKey: key, arrayIndex: index })
          }
        } else if (item !== null && typeof item === 'object') {
          for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
            if (typeof v !== 'string') continue
            for (const span of scanExpressions(v)) {
              found.push({ ...span, dataKey: key, arrayIndex: index, arrayKey: k })
            }
          }
        }
      })
    } else if (isExpressionMap(node.type, key, value)) {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (typeof v !== 'string') continue
        for (const span of scanExpressions(v)) found.push({ ...span, dataKey: key, objectKey: k })
      }
    }
  }
  return found
}

/**
 * True when any string on the resolution surface contains a valid expression:
 * top-level strings, one level of array-of-objects/strings (branch arms), a
 * built-in text map's values (HTTP headers), and a registry or custom node's
 * lists and objects. A built-in node's other nested objects are not scanned — codegen never resolves it, so it must not flip the
 * state-tracking mode either. Kept in lockstep with {@link findExpressions}: the gate and the resolver
 * must always agree on what counts as an expression, or expressions ship as
 * literal text in generated code.
 */
export function containsExpressions(node: WorkflowNode): boolean {
  return findExpressions(node).length > 0
}
