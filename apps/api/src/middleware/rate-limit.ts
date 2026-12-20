import { rateLimiter } from 'hono-rate-limiter'
import type { Context, MiddlewareHandler } from 'hono'
import type { AppEnv } from '../types.js'
import { rateLimitKey } from '../lib/client-ip.js'

/** How long a window is, in words: "a second", "a minute", "15 minutes", "an hour". */
function windowWords(windowMs: number): string {
  if (windowMs < 60_000) {
    const seconds = Math.max(1, Math.round(windowMs / 1000))
    return seconds === 1 ? 'a second' : `${seconds} seconds`
  }
  const minutes = Math.max(1, Math.round(windowMs / 60_000))
  if (minutes === 1) return 'a minute'
  if (minutes < 60) return `${minutes} minutes`
  const hours = Math.round(minutes / 60)
  return hours === 1 ? 'an hour' : `${hours} hours`
}

/** A limiter's refusal: the window it counts, so the page can say when to try again. */
export function tooManyRequests(windowMs: number): string {
  return `Too many requests. Try again within ${windowWords(windowMs)}.`
}

/**
 * Per-process, in-memory counters: they reset on restart and are not shared
 * between processes. The Node deployment runs several request workers and
 * Workers runs many isolates, each counting on its own, so these limits are
 * looser than stated there (on Workers, Cloudflare's own rate-limiting rules
 * are the real brake; the Workers install guide says so). The few that guard
 * a cost (a mail sent, a run recorded) are counted again in one place for all
 * of them, where the entry supplies a `SharedLimit`: the Node entry's main
 * process, or a Workers rate-limit binding. Keyed by the address app.ts
 * resolves — IPv6 by /64.
 */
export function createRateLimiter(config: {
  windowMs: number
  max: number
  keyGenerator?: (c: Context<AppEnv>) => string
  /** A request answered 4xx/5xx gives its count back: only what went through is limited. */
  skipFailedRequests?: boolean
}): MiddlewareHandler<AppEnv> {
  // Built on the first request: its store starts a cleanup timer, and a
  // Worker refuses timers in global scope, where a route module creates it.
  // On Workers that timer belongs to the first request and stops with it, so
  // old keys are not swept until the isolate is recycled; counts stay right,
  // as each key resets at its own window's end.
  let limiter: MiddlewareHandler<AppEnv> | undefined
  return (c, next) => {
    limiter ??= rateLimiter<AppEnv>({
      windowMs: config.windowMs,
      limit: config.max,
      // JSON like every other refusal, with a reason the page can show as it is.
      message: { error: tooManyRequests(config.windowMs) },
      keyGenerator: config.keyGenerator ?? ((c) => rateLimitKey(c.get('clientIp'))),
      skipFailedRequests: config.skipFailedRequests ?? false,
    })
    return limiter(c, next)
  }
}

/**
 * A per-key budget spent in units rather than requests — emails, where one
 * request may send many. In memory per instance, like the limiters above.
 */
export function createBudget(config: { windowMs: number; max: number }) {
  const buckets = new Map<string, { used: number; resetAt: number }>()
  return {
    /** Spends `cost` from the key's window; false (and nothing spent) when it would exceed the budget. */
    take(key: string, cost: number, now = Date.now()): boolean {
      if (buckets.size > 10_000) {
        for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k)
      }
      let bucket = buckets.get(key)
      if (!bucket || bucket.resetAt <= now) {
        bucket = { used: 0, resetAt: now + config.windowMs }
        buckets.set(key, bucket)
      }
      if (bucket.used + cost > config.max) return false
      bucket.used += cost
      return true
    },
    /** Whether the key has `cost` left in its window, spending nothing. */
    has(key: string, cost: number, now = Date.now()): boolean {
      const bucket = buckets.get(key)
      return !bucket || bucket.resetAt <= now || bucket.used + cost <= config.max
    },
    /**
     * Returns `cost` to the window it was spent from at `spentAt`: for a spend
     * that turned out to send nothing it should count. A window opened since
     * is left alone.
     */
    giveBack(key: string, cost: number, spentAt: number, now = Date.now()): void {
      const bucket = buckets.get(key)
      if (!bucket || bucket.resetAt <= now) return
      if (bucket.resetAt - config.windowMs > spentAt) return
      bucket.used = Math.max(0, bucket.used - cost)
    },
  }
}

export type Budget = ReturnType<typeof createBudget>
