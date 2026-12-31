/**
 * A limit counted in one place for every copy of the app that runs. The limiters in
 * `middleware/rate-limit.ts` count in memory, each process or isolate alone, so a limit is the stated
 * one times however many serve. Where the entry point has a counter they all share (the Node entry's
 * main process, a Workers Rate Limiting binding), the limits that guard a cost are taken from it as well
 * as from memory.
 */
export interface SharedLimit {
  /**
   * Counts `cost` (one by default) against `key`; false, spending nothing,
   * when that would pass the key's share for now. Never throws. A counter that
   * can only count one at a time (a Workers binding) is given only limits
   * spent one at a time.
   */
  take(key: string, cost?: number): Promise<boolean>
}

/** The shared limits an entry point may supply; each one absent leaves its in-memory limit alone. */
export interface SharedLimits {
  /** Requests for a sign-in link, and apart from them apps that register, by the caller's address. */
  signIn?: SharedLimit
  /** Sign-in links, by the email address one is sent to and the caller asking. */
  signInAddress?: SharedLimit
  /** Sign-in links an hour to one inbox, from every caller together. */
  signInInbox?: SharedLimit
  /** Invitation emails an hour, by the person sending them; one request may spend many. */
  inviteEmails?: SharedLimit
  /** Run deliveries, by the deploy's key. */
  runReports?: SharedLimit
}
