import type { RetryConfig } from '../runtime.js'

/** How a journal is set up. A provider gives its platform's own defaults and limits. */
export interface JournalOptions {
  /** Added to every `expectBy`: how late the next event may be before the tracker asks the platform. */
  graceMs: number
  /** Hold events this long, so a quick step's start and end travel in one call. 0 sends each at once. */
  batchMs: number
  /**
   * The most calls to the tracker one run of the code makes for its steps. A platform counts them against what
   * the workflow's own code may call (on Cloudflare 1,000 calls to its services on the Free plan, 10,000 on
   * Paid, for all the steps run between two waits), so past this the journal reports only the run's end, and
   * the tracker fills the rest in from the platform's record.
   */
  maxCalls: number
  /** What the platform does for a step that names no retries, and how long it lets one attempt take. */
  retry: RetryConfig
  stepTimeoutMs: number
  /** How long the platform waits for an event when no timeout is given. */
  waitTimeoutMs: number
}

/** A journal's settings where a provider gives none: Cloudflare Workflows' own defaults. */
export const JOURNAL_DEFAULTS: JournalOptions = {
  graceMs: 30_000,
  batchMs: 0,
  maxCalls: 400,
  retry: { limit: 5, delay: 10_000, backoff: 'exponential' },
  stepTimeoutMs: 10 * 60_000,
  waitTimeoutMs: 24 * 3_600_000,
}
