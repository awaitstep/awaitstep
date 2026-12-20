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
