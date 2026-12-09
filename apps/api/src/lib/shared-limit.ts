/**
 * A limit counted in one place for every copy of the app that runs. The limiters in
 * `middleware/rate-limit.ts` count in memory: right for one Node process, but on Workers each isolate
 * counts alone, so a limit there is the stated one times however many isolates serve. Where the entry
 * point has a counter they all share (a Workers Rate Limiting binding), the limits that guard a cost are
 * taken from it as well as from memory.
 */
export interface SharedLimit {
  /** Counts one against `key`; false when the key has had its share for now. Never throws. */
  take(key: string): Promise<boolean>
}

/** The shared limits an entry point may supply; each one absent leaves its in-memory limit alone. */
export interface SharedLimits {
  /** Requests for a sign-in link, by the caller's address. */
  signIn?: SharedLimit
  /** Sign-in links, by the email address one is sent to. */
  signInAddress?: SharedLimit
  /** Run deliveries, by the deploy's key. */
  runReports?: SharedLimit
}
