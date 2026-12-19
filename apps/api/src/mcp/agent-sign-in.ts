import { classifyHost, isLoopbackHost } from '@better-auth/core/utils/host'
import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider'
import type { DatabaseAdapter } from '@awaitstep/db'
import type { Auth, OAuthProviderOptions } from '../auth/config.js'
import type { AppDeps } from '../app.js'
import { oauthChallenge, oauthTokenVerifier } from './oauth-tokens.js'

/** How long a grant approved on the consent page waits for its app's first token. */
export const PENDING_GRANT_MS = 10 * 60_000

/** The MCP endpoint agent apps connect to, at the instance's public address. */
export function mcpResourceOf(baseURL: string): string {
  return `${new URL(baseURL).origin}/api/mcp`
}

/**
 * Why agent apps can't sign in to an instance at this address, or null when
 * they can. Their tokens name the address they were issued at, so it must be
 * one fixed address, and HTTPS unless it is this machine's own.
 */
export function agentSignInBlocked(baseURL: string, hosts: readonly string[] = []): string | null {
  const url = new URL(baseURL)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackHost(url.hostname))) {
    return `Agent apps need the instance on HTTPS (BETTER_AUTH_URL is ${url.origin}).`
  }
  if (hosts.some((host) => host !== url.host)) {
    return 'Agent apps need one fixed address; this instance follows the address it is opened at.'
  }
  return null
}

/**
 * The sign-in server's side of agent apps: where people sign in and approve,
 * and how a grant meets its token. `fetchClientMetadata` reads an app's
 * metadata document from its `client_id` URL, through the runtime's own guard.
 */
export function agentOAuthProvider(
  db: Pick<DatabaseAdapter, 'findPendingOAuthGrant' | 'claimLiveOAuthGrant'>,
  baseURL: string,
  fetchClientMetadata: ClientMetadataResourceFetch,
): OAuthProviderOptions {
  return {
    resource: mcpResourceOf(baseURL),
    loginPage: '/oauth/sign-in',
    consentPage: '/oauth/consent',
    grantForSession: (sessionId) => db.findPendingOAuthGrant(sessionId, PENDING_GRANT_MS),
    claimGrant: (grantId, userId) => db.claimLiveOAuthGrant(grantId, userId),
    fetchClientMetadata,
  }
}

/** The app's side: the endpoint's URL, how a token is read, the challenge a refusal carries. */
export function agentMcpDeps(auth: Auth, resource: string): NonNullable<AppDeps['mcp']> {
  return {
    resource,
    tokens: oauthTokenVerifier(auth, resource),
    challenge: oauthChallenge(auth, resource),
  }
}

/**
 * Reads an app's metadata document where there is no DNS to pin (a Worker):
 * HTTPS only, by name only, never following a redirect. A Worker's requests
 * leave through the edge, which reaches no private network; a host given as
 * an address is refused outright. The plugin bounds the time and the size.
 */
export const fetchClientMetadataByName: ClientMetadataResourceFetch = async (input, init) => {
  const request = new Request(input, init)
  const url = new URL(request.url)
  if (url.protocol !== 'https:') throw new TypeError('Client metadata must be served over HTTPS')
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    throw new TypeError('Client metadata is only read')
  }
  const host = classifyHost(url.hostname)
  if (host.literal !== 'fqdn' || host.kind !== 'public') {
    throw new TypeError('Client metadata must come from a public host name')
  }
  return fetch(request, { redirect: 'manual' })
}

/**
 * A discovery document without its DPoP fields. Tokens bound to an app's key
 * (DPoP) can't be checked here: each tool calls the API again with the same
 * token, which a proof made for one request doesn't cover. Unadvertised, apps
 * use plain bearer tokens.
 */
export async function withoutDpop(res: Response): Promise<Response> {
  if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return res
  const document = (await res
    .clone()
    .json()
    .catch(() => null)) as Record<string, unknown> | null
  if (!document || typeof document !== 'object') return res
  const kept = Object.fromEntries(
    Object.entries(document).filter(([name]) => !name.startsWith('dpop_')),
  )
  const headers = new Headers(res.headers)
  headers.delete('content-length')
  return new Response(JSON.stringify(kept), { status: res.status, headers })
}
