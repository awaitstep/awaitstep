import { createBudget, type Budget } from '../../middleware/rate-limit.js'

/** The limits main counts for every request worker (`SharedLimits`, by name). */
export const SHARED_LIMIT_NAMES = [
  'signIn',
  'signInAddress',
  'signInInbox',
  'inviteEmails',
  'runReports',
] as const
export type SharedLimitName = (typeof SHARED_LIMIT_NAMES)[number]
export type SharedLimitNumbers = Record<SharedLimitName, { windowMs: number; max: number }>

/** The most one call may spend: a request names at most this many addresses. */
const MAX_COST = 1_000

/** What better-auth's rate limiter asks of a storage: one request against a key's window. */
export interface ConsumeResult {
  allowed: boolean
  /** Seconds until the window frees up, when refused. */
  retryAfter: number | null
}

const MAX_AUTH_KEYS = 100_000

/**
 * better-auth's rolling window, kept in one place for every request worker:
 * the count resets once `window` seconds pass since the last allowed request,
 * and a full window refuses without counting. The same decision its own
 * memory store makes, so moving it here changes no limit.
 */
export function createAuthLimitStore(now: () => number = Date.now) {
  const entries = new Map<string, { count: number; lastRequest: number; expiresAt: number }>()
  const prune = (at: number) => {
    for (const [key, entry] of entries) if (entry.expiresAt <= at) entries.delete(key)
    if (entries.size <= MAX_AUTH_KEYS) return
    let over = entries.size - MAX_AUTH_KEYS
    for (const key of entries.keys()) {
      entries.delete(key)
      if (--over <= 0) break
    }
  }
  return {
    consume(key: string, rule: { window: number; max: number }): ConsumeResult {
      const at = now()
      if (entries.size > MAX_AUTH_KEYS / 2) prune(at)
      const windowMs = rule.window * 1000
      const entry = entries.get(key)
      if (!entry || entry.expiresAt <= at || at - entry.lastRequest >= windowMs) {
        entries.set(key, { count: 1, lastRequest: at, expiresAt: at + windowMs })
        return { allowed: true, retryAfter: null }
      }
      if (entry.count >= rule.max) {
        return {
          allowed: false,
          retryAfter: Math.max(1, Math.ceil((entry.lastRequest + windowMs - at) / 1000)),
        }
      }
      entry.count += 1
      entry.lastRequest = at
      entry.expiresAt = at + windowMs
      return { allowed: true, retryAfter: null }
    },
  }
}

export interface MainAnswersOptions {
  limits: SharedLimitNumbers
  /**
   * The proof the web server's own page calls to the API carry. One for every
   * request worker: a page rendered by one worker may call the API on another.
   */
  webHopSecret: string
}

/** Thrown for a call main does not answer. */
export class UnknownCallError extends Error {
  constructor(method: string) {
    super(`Unknown call: ${method}`)
    this.name = 'UnknownCallError'
  }
}

/**
 * The calls main answers itself, for request workers only: counts every
 * worker shares, and the web-hop secret. Arguments are checked: a worker's
 * message is not trusted to be well formed.
 */
export function createMainAnswers(options: MainAnswersOptions) {
  const budgets = Object.fromEntries(
    SHARED_LIMIT_NAMES.map((name) => [name, createBudget(options.limits[name])]),
  ) as Record<SharedLimitName, Budget>
  const authLimits = createAuthLimitStore()

  return (method: string, args: readonly unknown[]): unknown => {
    if (method === 'limit.take') {
      const [name, key, cost = 1] = args
      if (
        SHARED_LIMIT_NAMES.includes(name as SharedLimitName) &&
        typeof key === 'string' &&
        typeof cost === 'number' &&
        Number.isInteger(cost) &&
        cost >= 1 &&
        cost <= MAX_COST
      ) {
        return budgets[name as SharedLimitName].take(key, cost)
      }
    }
    if (method === 'auth.consume') {
      const [key, rule] = args as [unknown, { window?: unknown; max?: unknown } | undefined]
      if (
        typeof key === 'string' &&
        typeof rule?.window === 'number' &&
        typeof rule.max === 'number' &&
        rule.window > 0 &&
        rule.max >= 0
      ) {
        return authLimits.consume(key, { window: rule.window, max: rule.max })
      }
    }
    if (method === 'hop.secret' && args.length === 0) return options.webHopSecret
    throw new UnknownCallError(method)
  }
}
