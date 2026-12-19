import { requireMcpAuth } from '@better-auth/mcp'
import { GRANT_CLAIM, type Auth } from '../auth/config.js'

/** What an agent app's access token acts as: a grant, for the client it was issued to. */
export interface OAuthGrantToken {
  grantId: string
  clientId: string
}

/** Reads a request's OAuth access token: its grant, or null when the token does not verify. */
export type OAuthTokenVerifier = (request: Request) => Promise<OAuthGrantToken | null>

export function grantOfClaims(claims: Record<string, unknown>): OAuthGrantToken | null {
  const grantId = claims[GRANT_CLAIM]
  const clientId = claims['azp']
  return typeof grantId === 'string' && typeof clientId === 'string' ? { grantId, clientId } : null
}

/**
 * Checks a token the way the MCP endpoint does (signature, issuer, audience,
 * expiry), so every API request an agent app makes is judged alike.
 */
export function oauthTokenVerifier(auth: Auth, resource: string): OAuthTokenVerifier {
  const check = requireMcpAuth(auth, (_request, claims) => Response.json(claims), { resource })
  return async (request) => {
    const authorization = request.headers.get('authorization')
    if (!authorization) return null
    const res = await check(new Request(request.url, { headers: { authorization } }))
    if (!res.ok) return null
    return grantOfClaims((await res.json()) as Record<string, unknown>)
  }
}

/**
 * The `WWW-Authenticate` challenge a refused MCP request carries (RFC 9728):
 * where the client finds how to sign in again. Read once from the MCP check
 * itself, so it always names what the discovery documents serve.
 */
export function oauthChallenge(auth: Auth, resource: string): (url: string) => Promise<string> {
  const check = requireMcpAuth(auth, () => new Response(null), { resource })
  let challenge: string | undefined
  return async (url) => {
    if (challenge === undefined) {
      const res = await check(new Request(url, { method: 'POST' }))
      challenge = res.headers.get('www-authenticate') ?? 'Bearer'
    }
    return challenge
  }
}
