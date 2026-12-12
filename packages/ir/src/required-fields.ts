import { visibleFields, type ConfigSchemaSource } from './field-visibility.js'

function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  return false
}

/**
 * The required fields a node's data leaves empty, as field ids in schema
 * order. Only fields that show count: a field hidden by its `showWhen` is
 * never required, though its value stays in the node. Empty is unset, null,
 * blank text or an empty list; `0` and `false` are values. A secret is filled
 * from the environment at deploy, so it never counts as missing here.
 */
export function missingRequiredFields(
  source: ConfigSchemaSource,
  data: Record<string, unknown>,
): string[] {
  if (!source) return []
  const missing: string[] = []
  for (const [fieldId, field] of Object.entries(visibleFields(source, data))) {
    if (!field.required) continue
    // A secret is never typed into a node: it comes from the environment,
    // which Deploy's env check covers.
    if (field.type === 'secret') continue
    if (isEmpty(Object.hasOwn(data, fieldId) ? data[fieldId] : undefined)) missing.push(fieldId)
  }
  return missing
}

/**
 * The visible select fields whose stored value is not one of their options,
 * as field ids in schema order. Other fields' visibility is decided by these
 * values, so a stray one (`send_message` for `Send Message`) would hide what
 * the action needs without a word. A value holding an expression is left to
 * run time.
 */
export function invalidOptionFields(
  source: ConfigSchemaSource,
  data: Record<string, unknown>,
): string[] {
  if (!source) return []
  const invalid: string[] = []
  for (const [fieldId, field] of Object.entries(visibleFields(source, data))) {
    if (field.type !== 'select' && field.type !== 'multiselect') continue
    if (!field.options || !Object.hasOwn(data, fieldId) || isEmpty(data[fieldId])) continue
    const value = data[fieldId]
    const values = Array.isArray(value) ? value : [value]
    const options = new Set(field.options)
    const offered = (entry: unknown) =>
      typeof entry === 'string' && (options.has(entry) || entry.includes('{{'))
    if (!values.every(offered)) invalid.push(fieldId)
  }
  return invalid
}
