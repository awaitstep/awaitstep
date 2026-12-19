import tanstackServer from '@tanstack/react-start/server-entry'
import { checkDashboardPolicyExtra, withDashboardPolicy } from '@awaitstep/storage'
import { runWithCfContext } from './lib/cf-context'
import * as extensionsModule from 'virtual:awaitstep/extensions'
import { readInstance, type StatedInstance } from './extensions/instance-features'
import type { ExtensionContentSecurity } from './extensions/types'

interface Env {
  API: Fetcher
  ASSETS?: Fetcher
  /** The API's node registry, when not the public one: its icons may load. */
  REGISTRY_URL?: string
}

/** How long the Worker keeps the registry chosen while running, like the API's own rules cache. */
const CHOSEN_REGISTRY_MS = 30_000

/**
 * The web Worker. An install can choose another node registry while it runs
 * (`registryUrl` of `GET /api/instance`); its icons may then load too, so the
 * page policy asks the API which one, at most every 30 seconds, and falls
 * back to `REGISTRY_URL`. A package that states its instance (`instanceInfo`)
 * is never asked.
 */
export function createWebWorker(
  now: () => number = Date.now,
  stated: StatedInstance | undefined = extensionsModule.instanceInfo,
  extra: ExtensionContentSecurity | undefined = extensionsModule.contentSecurity,
) {
  // A source the policy would refuse stops the Worker here, not on every page. This runs as the
  // module loads, where Cloudflare allows no random values: nothing here may make a nonce.
  checkDashboardPolicyExtra(extra)
  let chosenRegistry: { url: string | null; at: number } | null = null

  async function registryFor(env: Env): Promise<string | undefined> {
    if (!chosenRegistry || now() - chosenRegistry.at >= CHOSEN_REGISTRY_MS) {
      chosenRegistry = { url: await askApi(env, stated), at: now() }
    }
    return chosenRegistry.url ?? env.REGISTRY_URL
  }

  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url)
      // The API, and the OAuth discovery documents agent apps (MCP) look for
      // at the origin's root.
      if (url.pathname.startsWith('/api/') || isAgentDiscovery(url.pathname)) {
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
        { registryUrl: await registryFor(env), extra },
      )
    },
  }
}

function isAgentDiscovery(pathname: string): boolean {
  return (
    pathname.startsWith('/.well-known/oauth-protected-resource') ||
    pathname.startsWith('/.well-known/oauth-authorization-server')
  )
}

/** The chosen registry, or null for none or when the API can't say: a page never fails over it. */
async function askApi(env: Env, stated: StatedInstance | undefined): Promise<string | null> {
  const instance = await readInstance(
    (path) => env.API.fetch(`https://api.internal${path}`),
    stated,
  )
  return instance.registryUrl ?? null
}

export default createWebWorker()
