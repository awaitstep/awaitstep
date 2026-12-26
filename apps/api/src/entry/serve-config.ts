import {
  SIGN_IN_LINKS_PER_ADDRESS,
  SIGN_IN_LINKS_PER_ADDRESS_HOURLY,
  SIGN_IN_LINKS_WINDOW_MS,
} from '../auth/config.js'
import { INVITE_EMAILS_PER_HOUR } from '../lib/email-budget.js'
import { REPORTS_PER_MINUTE } from '../lib/run-reports.js'
import type { SharedLimitNumbers } from './cluster/main-answers.js'
/** The ports and public address the Node image starts with. */
export interface ServeAddresses {
  apiPort: number
  webPort: number
  /** The address people open: sign-in redirects, OAuth callbacks, allowed origins. */
  baseURL: string
}

/**
 * Read from the environment. Without `BETTER_AUTH_URL` the address is the web
 * port's, which serves the dashboard and `/api` together, so a bare
 * `docker run -p 3000:3000` passes its own origin checks.
 *
 * `API_PORT` beats `PORT`: Railway, Render and App Platform set `PORT` to the
 * one port they route to, which must be the dashboard's. The web side reads
 * the same order (`apps/web/src/lib/node-api-base.ts`).
 */
export function serveAddressesFromEnv(env: Record<string, string | undefined>): ServeAddresses {
  const apiPort = port('API_PORT (or PORT)', env['API_PORT'] || env['PORT'] || '8080')
  const webPort = port('WEB_PORT', env['WEB_PORT'] || '3000')
  if (apiPort === webPort) {
    throw new Error(
      `The API and the dashboard can't share port ${apiPort}. On a platform that sets PORT, set API_PORT=8080 and WEB_PORT to the port it routes to.`,
    )
  }
  const baseURL = env['BETTER_AUTH_URL'] || `http://localhost:${webPort}`
  return { apiPort, webPort, baseURL }
}

function port(name: string, value: string): number {
  const parsed = Number(value)
  if (!/^\d+$/.test(value.trim()) || parsed < 1 || parsed > 65535) {
    throw new Error(`${name} must be a port number from 1 to 65535 (got "${value}")`)
  }
  return parsed
}

/** Request workers when `WORKERS` is not set. */
export const DEFAULT_WORKERS = 2

export interface WorkerCount {
  /** Request workers to start. */
  count: number
  /** Set when `WORKERS` asked for more than the machine's CPUs: what it asked for. */
  cappedFrom?: number
}

/**
 * How many request workers to start: `WORKERS`, default 2, never more than
 * `cpus`. Anything but a whole number from 1 up stops the start.
 */
export function workerCountFromEnv(
  env: Record<string, string | undefined>,
  cpus: number,
): WorkerCount {
  const raw = env['WORKERS']?.trim()
  const requested = raw ? Number(raw) : DEFAULT_WORKERS
  if (raw && (!/^\d+$/.test(raw) || requested < 1)) {
    throw new Error(`WORKERS must be a whole number from 1 up (got "${env['WORKERS']}")`)
  }
  const limit = Math.max(1, cpus)
  return requested > limit ? { count: limit, cappedFrom: requested } : { count: requested }
}

/**
 * The numbers of the limits main counts for every request worker: the
 * in-memory limits they stand over, so the whole install allows what one
 * process did. A worker that cannot reach main counts on its own by the same
 * numbers. The Workers entry takes signIn, signInAddress and runReports from
 * its rate-limit bindings (wrangler.jsonc). better-auth's own limits are
 * counted in main too. The rest stay per worker (the per-route limits, the
 * notification emails, which go only to an organization's own people):
 * brakes on floods, looser by the number of workers, as per isolate on Workers.
 */
export const SHARED_LIMITS: SharedLimitNumbers = {
  // better-auth's own rule for /sign-in/magic-link (auth/config.ts).
  signIn: { windowMs: 60_000, max: 5 },
  signInAddress: { windowMs: SIGN_IN_LINKS_WINDOW_MS, max: SIGN_IN_LINKS_PER_ADDRESS },
  signInInbox: { windowMs: 60 * 60_000, max: SIGN_IN_LINKS_PER_ADDRESS_HOURLY },
  inviteEmails: { windowMs: 60 * 60_000, max: INVITE_EMAILS_PER_HOUR },
  runReports: { windowMs: 60_000, max: REPORTS_PER_MINUTE },
}

/**
 * `NOTIFICATION_PRIVATE_HOSTS`: hosts on this server's own network that a
 * notification channel's webhook may use, separated by commas. `ntfy.lan` is
 * that host on any port, `ntfy.lan:8080` only on that one. Without the
 * setting every private address is refused.
 */
export function privateHostsFromEnv(
  env: Record<string, string | undefined>,
): (url: URL) => boolean {
  const entries = (env['NOTIFICATION_PRIVATE_HOSTS'] ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map(privateHost)
  return (url) =>
    entries.some(
      (entry) =>
        entry.hostname === url.hostname && (entry.port === null || entry.port === portOf(url)),
    )
}

function privateHost(entry: string): { hostname: string; port: string | null } {
  const url = URL.canParse(`http://${entry}`) ? new URL(`http://${entry}`) : null
  // Anything but a host and a port would be dropped by the URL without a word.
  if (!url || !/^(\[[^\]]+\]|[^:/?#@\s]+)(:\d+)?$/.test(entry)) {
    throw new Error(
      `NOTIFICATION_PRIVATE_HOSTS must list hosts like ntfy.lan or ntfy.lan:8080, separated by commas (got "${entry}")`,
    )
  }
  return { hostname: url.hostname, port: /:\d+$/.test(entry) ? portOf(url) : null }
}

function portOf(url: URL): string {
  return url.port || (url.protocol === 'https:' ? '443' : '80')
}
