/**
 * Where the dashboard's server side reaches the API under Node: `API_URL`, or
 * the API's own port on this machine. `API_PORT` beats `PORT`, because a
 * platform that sets `PORT` (Railway, Render, App Platform) means the
 * dashboard's port by it. Keep in step with the API's `serveAddressesFromEnv`.
 */
export function nodeApiBase(env: Record<string, string | undefined>): string {
  return env['API_URL'] || `http://localhost:${env['API_PORT'] || env['PORT'] || 8080}`
}
