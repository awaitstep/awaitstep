import { beforeEach, describe, expect, it } from 'vitest'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import {
  createAuth,
  DPOP_UNSUPPORTED,
  GRANT_ENDED,
  MAX_AGENT_APP_CHARS,
  NO_PENDING_GRANT,
  type AuthOptions,
} from '../auth/config.js'
import { withoutDpop } from '../mcp/agent-sign-in.js'
import { createSqliteApp, type SqliteApp } from './sqlite-app.js'

// The sign-in server itself, on a real database: an agent app's consent is
// recorded only under the grant the person just approved for that app, and
// tokens bound to an app's key (DPoP) are refused, as no request could carry
// a proof for each call a tool makes.

const BASE = 'http://localhost:8080'
const REDIRECT = 'http://127.0.0.1:9999/callback'
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'

let h: SqliteApp
let pending: { id: string; clientId: string } | null
/** Whether the grant is still live, as the database would answer. */
let live: boolean
let magicToken = ''

function agentAuth(more: Partial<AuthOptions> = {}) {
  return createAuth({
    baseURL: BASE,
    secret: 'x'.repeat(40),
    database: drizzleAdapter(h.db, { provider: 'sqlite', schema: h.schema }),
    rateLimit: false,
    sendMagicLink: async ({ token }) => {
      magicToken = token
    },
    oauthProvider: {
      resource: `${BASE}/api/mcp`,
      loginPage: '/oauth/sign-in',
      consentPage: '/oauth/consent',
      grantForSession: async () => pending,
      claimGrant: async () => live,
    },
    ...more,
  })
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${BASE}/api/auth${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })

async function register(auth: ReturnType<typeof agentAuth>, extra: object = {}) {
  return auth.handler(
    post('/oauth2/register', {
      client_name: 'Agent',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
      ...extra,
    }),
  )
}

async function signIn(auth: ReturnType<typeof agentAuth>) {
  await auth.api.signInMagicLink({ body: { email: 'ama@acme.test' }, headers: new Headers() })
  const verified = await auth.handler(
    new Request(`${BASE}/api/auth/magic-link/verify?token=${magicToken}&callbackURL=/`),
  )
  return verified.headers
    .getSetCookie()
    .map((c) => c.split(';')[0]!)
    .join('; ')
}

/** Starts an authorization as the signed-in person: the signed query the consent page answers with. */
async function signedQuery(auth: ReturnType<typeof agentAuth>, clientId: string, cookie: string) {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    scope: 'openid offline_access',
    state: 'st',
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    resource: `${BASE}/api/mcp`,
  })
  const res = await auth.handler(
    new Request(`${BASE}/api/auth/oauth2/authorize?${query}`, { headers: { cookie } }),
  )
  const to = res.headers.get('location') ?? ''
  expect(to, await res.clone().text()).toContain('/oauth/consent?')
  return to.slice(to.indexOf('?') + 1)
}

beforeEach(() => {
  h = createSqliteApp()
  pending = null
  live = true
})

describe('consenting to an agent app', () => {
  async function consent(oauthQuery: string, cookie: string) {
    const auth = agentAuth()
    return auth.handler(
      post('/oauth2/consent', { accept: true, oauth_query: oauthQuery }, { cookie }),
    )
  }

  async function setUp() {
    const auth = agentAuth()
    const { client_id: clientId } = (await (await register(auth)).json()) as { client_id: string }
    const cookie = await signIn(auth)
    return { clientId, cookie, query: await signedQuery(auth, clientId, cookie) }
  }

  it('answers with a code under the grant just approved for this app', async () => {
    const { clientId, cookie, query } = await setUp()
    pending = { id: 'grant-1', clientId }
    const res = await consent(query, cookie)
    expect(res.status).toBe(200)
    expect(((await res.json()) as { url: string }).url).toContain('code=')
  })

  it.each([
    ['no grant waits', () => null],
    ['the grant waiting is for another app', () => ({ id: 'grant-1', clientId: 'other-app' })],
  ])('is refused when %s', async (_case, waiting) => {
    const { cookie, query } = await setUp()
    pending = waiting()
    const res = await consent(query, cookie)
    expect(res.status).toBe(403)
    expect(await res.text()).toContain(NO_PENDING_GRANT)
  })
})

describe('registering an agent app', () => {
  it('stores nothing for one that says more of itself than any app does', async () => {
    const res = await register(agentAuth(), { client_name: 'A'.repeat(MAX_AGENT_APP_CHARS) })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: 'invalid_client_metadata' })
    expect(await h.db.select().from(h.schema.oauthClient)).toEqual([])
  })
})

describe('refreshing an agent app’s token', () => {
  const form = (body: Record<string, string>) =>
    new Request(`${BASE}/api/auth/oauth2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body),
    })

  /** Signs in, approves and trades the code: the app's first tokens. */
  async function connect() {
    const auth = agentAuth()
    const { client_id: clientId } = (await (await register(auth)).json()) as { client_id: string }
    const cookie = await signIn(auth)
    const query = await signedQuery(auth, clientId, cookie)
    pending = { id: 'grant-1', clientId }
    const consented = await auth.handler(
      post('/oauth2/consent', { accept: true, oauth_query: query }, { cookie }),
    )
    const code = new URL(((await consented.json()) as { url: string }).url).searchParams.get(
      'code',
    )!
    const tokens = await auth.handler(
      form({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT,
        client_id: clientId,
        code_verifier: VERIFIER,
        resource: `${BASE}/api/mcp`,
      }),
    )
    expect(tokens.status, await tokens.clone().text()).toBe(200)
    const { refresh_token: refreshToken } = (await tokens.json()) as { refresh_token: string }
    return { auth, clientId, refreshToken }
  }

  it.each([
    ['works while the grant is live', true, 200],
    ['is refused once the grant was revoked or ran out', false, 400],
  ])('%s', async (_case, stillLive, status) => {
    const { auth, clientId, refreshToken } = await connect()
    live = stillLive
    const res = await auth.handler(
      form({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
        resource: `${BASE}/api/mcp`,
      }),
    )
    expect(res.status).toBe(status)
    if (!stillLive) expect(await res.text()).toContain(GRANT_ENDED)
  })
})

describe('a sign-in that failed with nowhere to go back to', () => {
  it.each([
    ['the dashboard’s own page', {}, `${BASE}/oauth/error`],
    ['the dashboard’s, where that is another address', { webUrl: 'https://app.test' }, 'https://app.test/oauth/error'], // prettier-ignore
    ['the host the person is at, where hosts are followed', { hosts: ['dev.test'] }, '/oauth/error'], // prettier-ignore
    ['a page of the caller’s own', { errorPage: 'https://acme.test/oops' }, 'https://acme.test/oops'], // prettier-ignore
  ])('is shown on %s', async (_, more, page) => {
    const auth = agentAuth(more)
    const opened = await auth.handler(new Request(`${BASE}/api/auth/error?error=access_denied`))
    expect(opened.headers.get('location')).toBe(`${page}?error=access_denied`)
    // An app nobody knows: its own address can't be trusted with the answer.
    const unknown = await auth.handler(
      new Request(`${BASE}/api/auth/oauth2/authorize?client_id=nobody&response_type=code&redirect_uri=${REDIRECT}`), // prettier-ignore
    )
    expect(unknown.headers.get('location')).toMatch(`${page}?error=invalid_client`)
  })
})

describe('tokens bound to an app’s key (DPoP)', () => {
  it('are refused at registration', async () => {
    const res = await register(agentAuth(), { dpop_bound_access_tokens: true })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain(DPOP_UNSUPPORTED)
  })

  it('are refused at the token endpoint', async () => {
    const res = await agentAuth().handler(
      new Request(`${BASE}/api/auth/oauth2/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', dpop: 'proof' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: 'c',
          code_verifier: VERIFIER,
        }),
      }),
    )
    expect(res.status).toBe(400)
    expect(await res.text()).toContain(DPOP_UNSUPPORTED)
  })

  it('are not advertised by the discovery document', async () => {
    const res = await agentAuth().handler(
      new Request(`${BASE}/api/auth/.well-known/oauth-authorization-server`),
    )
    expect(
      Object.keys((await res.clone().json()) as object).some((k) => k.startsWith('dpop_')),
    ).toBe(true)
    const served = (await (await withoutDpop(res)).json()) as Record<string, unknown>
    expect(Object.keys(served).filter((k) => k.startsWith('dpop_'))).toEqual([])
    expect(served['token_endpoint']).toBe(`${BASE}/api/auth/oauth2/token`)
  })
})
