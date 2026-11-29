import tanstackServer from '@tanstack/react-start/server-entry'
import { withDashboardPolicy } from '@awaitstep/storage'
import { runWithCfContext } from './lib/cf-context'

interface Env {
  API: Fetcher
  ASSETS?: Fetcher
  /** The API's node registry, when not the public one: its icons may load. */
  REGISTRY_URL?: string
}

/** How long the Worker keeps the registry an owner chose, like the API's own rules cache. */
const OWNER_REGISTRY_MS = 30_000

/**
 * The web Worker. An owner can choose another node registry in Instance
 * settings; its icons may then load too, so the page policy asks the API
 * which one, at most every 30 seconds, and falls back to `REGISTRY_URL`.
 */
export function createWebWorker(now: () => number = Date.now) {
  let ownerRegistry: { url: string | null; at: number } | null = null

  async function registryFor(env: Env): Promise<string | undefined> {
    if (!ownerRegistry || now() - ownerRegistry.at >= OWNER_REGISTRY_MS) {
      ownerRegistry = { url: await askApi(env), at: now() }
    }
    return ownerRegistry.url ?? env.REGISTRY_URL
  }

  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url)
      if (url.pathname.startsWith('/api/')) {
        return env.API.fetch(request)
      }
      // The page's Content-Security-Policy: its scripts carry this response's
      // nonce, handed to the router as request context — never read from the
      // request, so a client cannot choose it.
      return withDashboardPolicy(
        (nonce) =>
          runWithCfContext({ bindings: { API: env.API }, originalRequest: request }, () =>
            tanstackServer.fetch(request, { context: { nonce } }),
          ),
        { registryUrl: await registryFor(env) },
      )
    },
  }
}

/** The owner's registry, or null for none or when the API can't say: a page never fails over it. */
async function askApi(env: Env): Promise<string | null> {
  try {
    const res = await env.API.fetch('https://api.internal/api/instance/registry')
    if (!res.ok) return null
    const body = (await res.json()) as { registryUrl?: unknown }
    return typeof body.registryUrl === 'string' ? body.registryUrl : null
  } catch {
    return null
  }
}

export default createWebWorker()
