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
 */
export function serveAddressesFromEnv(env: Record<string, string | undefined>): ServeAddresses {
  const apiPort = Number(env['PORT'] || 8080)
  const webPort = Number(env['WEB_PORT'] || 3000)
  const baseURL = env['BETTER_AUTH_URL'] || `http://localhost:${webPort}`
  return { apiPort, webPort, baseURL }
}
