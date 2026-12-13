import type { ConfigField } from '@awaitstep/ir'

/** Whether a value counts as held: not unset, blank text or an empty list or object. */
export function hasValue(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim() !== ''
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'object') return Object.keys(value).length > 0
  return true
}

/**
 * Whether a field's label says "Optional": not required, with no default to
 * fall back on. A switch is always on or off, so it never does.
 */
export function fieldIsOptional(field: ConfigField): boolean {
  if (field.required || field.type === 'boolean') return false
  return field.default === undefined
}

/** Option values the built-in nodes store, in plain words. */
const OPTION_LABELS: Readonly<Record<string, string>> = {
  forEach: 'For each item',
  while: 'While a condition holds',
  times: 'A number of times',
  exponential: 'Exponential',
  linear: 'Linear',
  constant: 'Constant',
}

/** What a select shows for a stored option; values with no plain words show as stored. */
export function optionLabel(option: string): string {
  return Object.hasOwn(OPTION_LABELS, option) ? OPTION_LABELS[option]! : option
}
