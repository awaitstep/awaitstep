/**
 * A version override merged over the shared config. An object merges key by
 * key, an array or scalar replaces, and `null` removes the key — so a later
 * version can move or drop a field instead of leaving a stale copy behind.
 * A field's own value of `null` (a null default) can therefore not be set
 * through an override; leave the key out instead.
 */
export function deepMerge(
  base: Record<string, unknown>,
  overrides: Record<string, unknown>,
): Record<string, unknown> {
  const result = { ...base }
  for (const [key, value] of Object.entries(overrides)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      throw new Error(`Unsafe override key: ${key}`)
    }
    if (value === null) {
      delete result[key]
      continue
    }
    if (
      typeof value === 'object' &&
      !Array.isArray(value) &&
      typeof result[key] === 'object' &&
      result[key] !== null &&
      !Array.isArray(result[key])
    ) {
      result[key] = deepMerge(
        result[key] as Record<string, unknown>,
        value as Record<string, unknown>,
      )
    } else {
      result[key] = value
    }
  }
  return result
}
