import type { ProcessLogEntry, TestSessionLogPage } from '@awaitstep/codegen'

/**
 * What becomes of one line of output: shown as it came (`false`), dropped
 * (`true`), or shown as this entry instead.
 */
export type LineTaken = boolean | Pick<ProcessLogEntry, 'stream' | 'text'>

/**
 * A container reports its logs as two whole buffers, so a page has to track
 * how far it has read into *each* of them. A single count cannot: once
 * stdout grows, the same count lands at a different place in the combined
 * list, skipping new stdout lines and resending stderr ones — and wrangler
 * writes warnings to stderr in almost every session.
 *
 * The cursor is therefore `"<stdout>:<stderr>"`. A trailing line with no
 * newline is still being written, so it is held back until it is complete
 * rather than delivered in pieces.
 */
export function logPageFromBuffers(
  buffers: { stdout?: string; stderr?: string },
  after?: string,
  now: number = Date.now(),
  lines: {
    /** Lines left out of Output (cheap: asked of every line, on every page). */
    skip?: (line: string) => boolean
    /** The entry a shown line is sent as, if not as it came: asked only of the lines this page sends. */
    shape?: (line: string) => Pick<ProcessLogEntry, 'stream' | 'text'> | undefined
  } = {},
): TestSessionLogPage {
  const seen = parseCursor(after)
  // Skipped lines are left out before counting, so the cursor counts only what is shown.
  const shown = (text: string[]) => (lines.skip ? text.filter((line) => !lines.skip!(line)) : text)
  const stdout = shown(completeLines(buffers.stdout))
  const stderr = shown(completeLines(buffers.stderr))
  const sent = (text: string[], stream: ProcessLogEntry['stream']) =>
    text.map((line) => ({ timestamp: now, ...(lines.shape?.(line) ?? { stream, text: line }) }))

  const entries: ProcessLogEntry[] = [
    ...sent(stdout.slice(seen.stdout), 'stdout'),
    ...sent(stderr.slice(seen.stderr), 'stderr'),
  ]
  return { entries, cursor: `${stdout.length}:${stderr.length}` }
}

/**
 * A page over entries that already carry their own clock and arrive in one
 * ordered stream (the node runner's log file). The cursor counts every entry
 * ever appended, so it keeps advancing even once old entries are dropped.
 */
export function logPageFromEntries(
  entries: readonly ProcessLogEntry[],
  total: number,
  after?: string,
): TestSessionLogPage {
  const seen = Number.parseInt(after ?? '0', 10)
  const from = Number.isFinite(seen) && seen > 0 ? seen : 0
  // `total` counts entries ever written; the oldest may already be gone.
  const dropped = Math.max(0, total - entries.length)
  return { entries: entries.slice(Math.max(0, from - dropped)), cursor: String(total) }
}

export function completeLines(buffer: string | undefined): string[] {
  if (!buffer) return []
  const lines = buffer.split('\n')
  // Anything after the final newline is a partial write still in flight.
  lines.pop()
  return lines.filter((line) => line.length > 0)
}

function parseCursor(after: string | undefined): { stdout: number; stderr: number } {
  const [stdout, stderr] = (after ?? '').split(':').map((part) => Number.parseInt(part, 10))
  return {
    stdout: Number.isFinite(stdout) && stdout > 0 ? stdout : 0,
    stderr: Number.isFinite(stderr) && stderr > 0 ? stderr : 0,
  }
}
