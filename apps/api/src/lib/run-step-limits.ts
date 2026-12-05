/** A step's output is kept up to this many characters of JSON; past it, cut and flagged. */
export const STEP_OUTPUT_LIMIT = 64 * 1024

/** All of one run's step outputs together, in characters: later steps' are cut past it. */
export const STEP_OUTPUTS_PER_RUN_LIMIT = 1024 * 1024

export function storedOutput(
  output: unknown,
  room = STEP_OUTPUT_LIMIT,
): { output: string | null; outputTruncated: boolean } {
  if (output === undefined || output === null) return { output: null, outputTruncated: false }
  let json: string
  try {
    json = JSON.stringify(output) ?? 'null'
  } catch {
    json = JSON.stringify(String(output))
  }
  const limit = Math.max(0, Math.min(STEP_OUTPUT_LIMIT, room))
  if (json.length <= limit) return { output: json, outputTruncated: false }
  return { output: json.slice(0, limit), outputTruncated: true }
}
