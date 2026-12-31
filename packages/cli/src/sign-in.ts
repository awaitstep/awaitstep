import { createHash, randomBytes } from 'node:crypto'

/**
 * Signing the CLI in to an instance, the way any app signs in to it: the
 * instance's own discovery document, a one-time code challenge (PKCE), and a
 * browser that comes back to an address on this computer. Nothing here opens a
 * browser, listens on a port or touches disk: the command passes those in.
 */

export interface SignInEndpoints {
  authorization_endpoint: string
  token_endpoint: string
  registration_endpoint?: string
}

export interface Tokens {
  clientId: string
  accessToken: string
  refreshToken?: string
  /** When the access token stops working, in ms since the epoch. */
  expiresAt: number
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** The resource the instance issues app tokens for; its API accepts them too. */
export const tokenResource = (instance: string) => `${instance}/api/mcp`

const base64url = (bytes: Buffer) => bytes.toString('base64url')

export function newChallenge(random: (size: number) => Buffer = randomBytes) {
  const verifier = base64url(random(32))
  return {
    verifier,
    challenge: base64url(createHash('sha256').update(verifier).digest()),
    state: base64url(random(16)),
  }
}

async function jsonOf(res: Response, what: string): Promise<Record<string, unknown>> {
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok || !body) {
    const reason = body?.['error_description'] ?? body?.['error'] ?? body?.['message']
    throw new Error(
      `${what} failed (${res.status})${typeof reason === 'string' ? `: ${reason}` : ''}`,
    )
  }
  return body
}

export async function discover(fetch: Fetch, instance: string): Promise<SignInEndpoints> {
  const res = await fetch(`${instance}/api/auth/.well-known/oauth-authorization-server`)
  const body = await jsonOf(res, 'Reading how to sign in')
  const { authorization_endpoint, token_endpoint, registration_endpoint } = body
  if (typeof authorization_endpoint !== 'string' || typeof token_endpoint !== 'string') {
    throw new Error('This instance does not offer sign-in for apps')
  }
  return {
    authorization_endpoint,
    token_endpoint,
    ...(typeof registration_endpoint === 'string' && { registration_endpoint }),
  }
}

/** Registers this computer's CLI as an app that comes back to `redirectUri`. */
export async function registerClient(
  fetch: Fetch,
  endpoints: SignInEndpoints,
  redirectUri: string,
): Promise<string> {
  if (!endpoints.registration_endpoint) {
    throw new Error('This instance does not let apps register themselves')
  }
  const res = await fetch(endpoints.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'AwaitStep CLI',
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  })
  const body = await jsonOf(res, 'Registering the CLI')
  if (typeof body['client_id'] !== 'string')
    throw new Error('Registering the CLI gave no client id')
  return body['client_id']
}

/** The address to open in the browser. */
export function authorizationUrl(
  endpoints: SignInEndpoints,
  ask: {
    instance: string
    clientId: string
    redirectUri: string
    challenge: string
    state: string
  },
): string {
  const url = new URL(endpoints.authorization_endpoint)
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: ask.clientId,
    redirect_uri: ask.redirectUri,
    code_challenge: ask.challenge,
    code_challenge_method: 'S256',
    state: ask.state,
    scope: 'openid offline_access',
    resource: tokenResource(ask.instance),
  }).toString()
  return url.toString()
}

/**
 * Reads the browser's return. A `state` that is not the one sent means the
 * answer belongs to some other request, and its code is not used.
 */
export function codeFromCallback(callbackUrl: string, state: string): string {
  const params = new URL(callbackUrl, 'http://127.0.0.1').searchParams
  const error = params.get('error_description') ?? params.get('error')
  if (error) throw new Error(`Sign-in was not completed: ${error}`)
  const code = params.get('code')
  if (!code || params.get('state') !== state) {
    throw new Error('Sign-in was not completed: the answer did not match this request')
  }
  return code
}

function tokensOf(
  clientId: string,
  body: Record<string, unknown>,
  now: number,
  kept?: string,
): Tokens {
  const { access_token, refresh_token, expires_in } = body
  if (typeof access_token !== 'string') throw new Error('The instance gave no access token')
  const refreshToken = typeof refresh_token === 'string' ? refresh_token : kept
  return {
    clientId,
    accessToken: access_token,
    ...(refreshToken !== undefined && { refreshToken }),
    expiresAt: now + (typeof expires_in === 'number' ? expires_in : 0) * 1000,
  }
}

export async function exchangeCode(
  fetch: Fetch,
  endpoints: SignInEndpoints,
  given: {
    instance: string
    clientId: string
    redirectUri: string
    code: string
    verifier: string
  },
  now = Date.now(),
): Promise<Tokens> {
  const res = await fetch(endpoints.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: given.code,
      redirect_uri: given.redirectUri,
      client_id: given.clientId,
      code_verifier: given.verifier,
      resource: tokenResource(given.instance),
    }),
  })
  return tokensOf(given.clientId, await jsonOf(res, 'Signing in'), now)
}

/** Tokens stop being used this long before they run out, so a request never carries a dying one. */
const EXPIRY_MARGIN_MS = 60_000

export const needsRefresh = (tokens: Tokens, now = Date.now()) =>
  tokens.expiresAt - EXPIRY_MARGIN_MS <= now

/** A fresh access token from the refresh token; the old refresh token is kept when no new one comes. */
export async function refreshTokens(
  fetch: Fetch,
  endpoints: SignInEndpoints,
  instance: string,
  tokens: Tokens,
  now = Date.now(),
): Promise<Tokens> {
  if (!tokens.refreshToken) throw new Error('Signed out: run `awaitstep login`')
  const res = await fetch(endpoints.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: tokens.clientId,
      resource: tokenResource(instance),
    }),
  })
  if (res.status === 400 || res.status === 401) {
    throw new Error('Signed out: this computer’s access ended. Run `awaitstep login`')
  }
  return tokensOf(
    tokens.clientId,
    await jsonOf(res, 'Renewing the sign-in'),
    now,
    tokens.refreshToken,
  )
}
