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
