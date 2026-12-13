/**
 * What a log line may say of an error met while reading a run: its kind and
 * code. Never its message: a query's quotes the statement's values and a
 * provider's quotes its answer, which hold what people's steps returned.
 */
export function errorForLog(error: unknown): { error: string; code?: string } {
  const name = error instanceof Error ? (short(error.name) ?? 'Error') : typeof error
  const code = codeOf(error) ?? codeOf((error as { cause?: unknown } | null)?.cause)
  return { error: name, ...(code !== undefined && { code }) }
}

/** A SQLSTATE, an errno or an HTTP status: short, and none of anyone's words. */
function codeOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { code, status } = value as { code?: unknown; status?: unknown }
  return short(code) ?? (typeof status === 'number' ? String(status) : undefined)
}

function short(value: unknown): string | undefined {
  return typeof value === 'string' && /^\w{1,40}$/.test(value) ? value : undefined
}
