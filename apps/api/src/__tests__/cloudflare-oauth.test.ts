import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { storable } from '../lib/connection-fields.js'
import {
  createTestApp,
  mockDb,
  patchStoredConnection,
  recordedAuditEvents,
  resetStore,
  setTestOrgRole,
  TEST_ORG_ID,
  TEST_ORG_SLUG,
  TEST_PROJECT_ID,
  TEST_PROJECT_SLUG,
  TEST_USER_ID,
  TEST_WORKSPACE_ID,
} from './helpers.js'
import type { CloudflareOAuthRuntime } from '../lib/cloudflare-oauth-config.js'

const CONFIG: CloudflareOAuthRuntime = {
  stub: false,
  clientId: 'client-id',
  clientSecret: 'client-secret',
  authorizeUrl: 'https://cf.test/oauth2/auth',
  tokenUrl: 'https://cf.test/oauth2/token',
  revokeUrl: 'https://cf.test/oauth2/revoke',
  apiBaseUrl: 'https://cf.test/client/v4',
  redirectUri: 'http://api.test/api/oauth/cloudflare/callback',
  scopes: ['account.read', 'workers-scripts.admin'],
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function stubCloudflare(overrides?: { token?: Response; accounts?: Response }) {
  const mock = vi.fn<typeof fetch>(async (input) => {
    const url = String(input)
    if (url === CONFIG.tokenUrl) {
      return (
        overrides?.token ??
        json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 })
      )
    }
    if (url.startsWith(`${CONFIG.apiBaseUrl}/accounts`)) {
      return overrides?.accounts ?? json({ result: [{ id: 'acct-1', name: 'Acme' }] })
    }
    if (url === CONFIG.revokeUrl) return new Response(null, { status: 200 })
    throw new Error(`unexpected Cloudflare call: ${url}`)
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

/** Starts an authorization, the body built from a query-style string. */
function postStart(app: ReturnType<typeof createTestApp>, query: string) {
  return app.request('/api/oauth/cloudflare/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.fromEntries(new URLSearchParams(query))),
  })
}

async function start(app: ReturnType<typeof createTestApp>): Promise<URL> {
  const res = await postStart(app, `org=${TEST_ORG_SLUG}`)
  expect(res.status).toBe(200)
  return new URL(((await res.json()) as { url: string }).url)
}

describe('Cloudflare OAuth routes', () => {
  let app: ReturnType<typeof createTestApp>

  beforeEach(() => {
    resetStore()
    app = createTestApp({ cloudflareOAuth: CONFIG, webUrl: 'http://web.test' })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('sends the browser to authorization with state and PKCE', async () => {
    const location = await start(app)
    expect(location.origin + location.pathname).toBe(CONFIG.authorizeUrl)
    expect(location.searchParams.get('client_id')).toBe('client-id')
    expect(location.searchParams.get('redirect_uri')).toBe(CONFIG.redirectUri)
    expect(location.searchParams.get('response_type')).toBe('code')
    expect(location.searchParams.get('code_challenge_method')).toBe('S256')
    expect(location.searchParams.get('code_challenge')).toBeTruthy()
    expect(location.searchParams.get('scope')).toBe(
      'account.read workers-scripts.admin offline_access',
    )
    expect(location.searchParams.get('state')).toBeTruthy()
  })

  it('refuses a start without an org', async () => {
    const res = await postStart(app, '')
    expect(res.status).toBe(422)
  })

  it('refuses a start for an org the caller is not in', async () => {
    const res = await postStart(app, 'org=somebody-else')
    expect(res.status).toBe(404)
  })

  it('refuses a start by a member who cannot manage the organization', async () => {
    setTestOrgRole('member')
    const res = await postStart(app, `org=${TEST_ORG_SLUG}`)
    expect(res.status).toBe(403)
  })

  it('exchanges the code and reports the account back on the connections page', async () => {
    const fetchMock = stubCloudflare()
    const location = await start(app)
    const state = location.searchParams.get('state')!

    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    expect(res.status).toBe(302)
    const back = new URL(res.headers.get('location')!)
    expect(back.origin).toBe('http://web.test')
    expect(back.pathname).toBe(`/${TEST_ORG_SLUG}/connections`)
    expect(back.searchParams.get('oauth')).toBe('ok')
    expect(back.searchParams.get('account')).toBe('Acme')
    expect(back.searchParams.get('connected')).toBe('1')
    expect(back.toString()).not.toContain('access-1')
    expect(back.toString()).not.toContain('refresh-1')

    const saved = (await mockDb.listConnections(TEST_ORG_ID)).data[0]
    expect(saved?.name).toBe('Acme')
    expect(saved?.tokenStatus).toBe('active')
    // The row carries no expiry: the access token's hour is in credentials.
    expect(saved?.tokenExpiresAt).toBeNull()
    // What a list shows of the grant is stored beside it; the grant itself is not listed.
    expect(saved).toMatchObject({ authKind: 'oauth', accountSuffix: 'ct-1' })
    expect(saved).not.toHaveProperty('credentials')
    expect(
      JSON.parse((await mockDb.getProviderConnectionById(saved!.id))!.credentials),
    ).toMatchObject({
      authKind: 'oauth',
      accountId: 'acct-1',
      apiToken: 'access-1',
      refreshToken: 'refresh-1',
      scopes: 'account.read workers-scripts.admin',
    })

    const listed = await app.request(`/api/connections?organizationId=${TEST_ORG_ID}`)
    const summary = (await listed.json()).data[0]
    expect(summary.authKind).toBe('oauth')
    expect(summary.canDeploy).toBe(true)
    expect(summary).not.toHaveProperty('credentials')

    const tokenCall = fetchMock.mock.calls.find(([url]) => String(url) === CONFIG.tokenUrl)
    expect(tokenCall).toBeDefined()
    const body = new URLSearchParams(String(tokenCall![1]?.body))
    expect(body.get('grant_type')).toBe('authorization_code')
    expect(body.get('code')).toBe('code-1')
    expect(body.get('code_verifier')).toBeTruthy()
    expect(body.get('redirect_uri')).toBe(CONFIG.redirectUri)
  })

  it('uses each state once', async () => {
    stubCloudflare()
    const location = await start(app)
    const state = location.searchParams.get('state')!
    const path = `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`
    expect((await app.request(path)).status).toBe(302)
    expect((await app.request(path)).status).toBe(400)
  })

  it('reports the grant but saves no connection from the stub', async () => {
    stubCloudflare()
    const stubApp = createTestApp({
      cloudflareOAuth: { ...CONFIG, stub: true },
      webUrl: 'http://web.test',
    })
    const location = await start(stubApp)
    const state = location.searchParams.get('state')!
    const res = await stubApp.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    const back = new URL(res.headers.get('location')!)
    expect(back.searchParams.get('oauth')).toBe('ok')
    expect(back.searchParams.get('connected')).toBeNull()
    expect((await mockDb.listConnections(TEST_ORG_ID)).data).toHaveLength(0)
  })

  it.each([
    { error: 'access_denied', oauth: 'denied', description: undefined },
    {
      error: 'invalid_scope',
      oauth: 'error',
      description: "The OAuth 2.0 Client is not allowed to request scope 'account.read'.",
    },
  ])(
    'reports $error as $oauth without exchanging a code',
    async ({ error, oauth, description }) => {
      const fetchMock = stubCloudflare()
      const location = await start(app)
      const state = location.searchParams.get('state')!
      const query = new URLSearchParams({
        error,
        ...(description && { error_description: description }),
        state,
      })
      const res = await app.request(`/api/oauth/cloudflare/callback?${query}`)
      expect(res.status).toBe(302)
      const back = new URL(res.headers.get('location')!)
      expect(back.searchParams.get('oauth')).toBe(oauth)
      expect(back.searchParams.get('reason')).toBe(error)
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it('reports a failed exchange back on the page', async () => {
    stubCloudflare({
      token: json({ error: 'invalid_grant', error_description: 'code expired' }, 400),
    })
    const location = await start(app)
    const state = location.searchParams.get('state')!
    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    expect(res.status).toBe(302)
    const back = new URL(res.headers.get('location')!)
    expect(back.searchParams.get('oauth')).toBe('error')
    expect(back.searchParams.get('reason')).toBe('exchange')
  })

  it('reports a grant that reaches no accounts', async () => {
    const fetchMock = stubCloudflare({ accounts: json({ result: [] }) })
    const location = await start(app)
    const state = location.searchParams.get('state')!
    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    expect(res.status).toBe(302)
    const back = new URL(res.headers.get('location')!)
    expect(back.searchParams.get('oauth')).toBe('error')
    expect(back.searchParams.get('reason')).toBe('no_accounts')
    const revoke = fetchMock.mock.calls.find(([url]) => String(url) === CONFIG.revokeUrl)
    expect(revoke).toBeDefined()
    expect(new URLSearchParams(String(revoke![1]?.body)).get('token')).toBe('refresh-1')
  })

  it('refuses a grant that covers several accounts and withdraws it', async () => {
    const fetchMock = stubCloudflare({
      accounts: json({
        result: [
          { id: 'acct-1', name: 'Acme' },
          { id: 'acct-2', name: 'Beta' },
        ],
      }),
    })
    const location = await start(app)
    const state = location.searchParams.get('state')!
    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    const back = new URL(res.headers.get('location')!)
    expect(back.searchParams.get('reason')).toBe('multiple_accounts')
    const revoke = fetchMock.mock.calls.find(([url]) => String(url) === CONFIG.revokeUrl)
    expect(revoke).toBeDefined()
  })

  it('refuses a callback after the caller loses manage settings', async () => {
    const org = await mockDb.getOrganizationIfMember(TEST_USER_ID, { slug: TEST_ORG_SLUG })
    vi.spyOn(mockDb, 'getOrganizationIfMember')
      .mockResolvedValueOnce(org)
      .mockResolvedValueOnce(null)
    const fetchMock = stubCloudflare()
    const location = await start(app)
    const state = location.searchParams.get('state')!
    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    const back = new URL(res.headers.get('location')!)
    expect(back.searchParams.get('reason')).toBe('forbidden')
    expect(fetchMock.mock.calls.some(([url]) => String(url) === CONFIG.tokenUrl)).toBe(false)
  })

  it('caps how many authorizations one person can keep pending', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await postStart(app, `org=${TEST_ORG_SLUG}`)).status).toBe(200)
    }
    const sixth = await postStart(app, `org=${TEST_ORG_SLUG}`)
    expect(sixth.status).toBe(429)
  })

  it('counts a start against the write limit, not just the pending cap', async () => {
    const res = await postStart(app, `org=${TEST_ORG_SLUG}`)
    expect(res.status).toBe(200)
    // The write limiter's own budget (30 a minute), as its headers report it.
    const limits = [...res.headers.entries()].filter(([name]) => name.startsWith('ratelimit'))
    expect(limits.map(([, value]) => value).join(' ')).toMatch(/\b30\b/)
  })

  it('starts nothing from a link: a GET is not a start', async () => {
    const res = await app.request(`/api/oauth/cloudflare/start?org=${TEST_ORG_SLUG}`)
    expect(res.status).toBe(404)
    // The cap would still allow five starts: the GET recorded none.
    for (let i = 0; i < 5; i++) {
      expect((await postStart(app, `org=${TEST_ORG_SLUG}`)).status).toBe(200)
    }
  })

  it('refuses a start sent with the session from another site', async () => {
    const guarded = createTestApp({
      cloudflareOAuth: CONFIG,
      webUrl: 'http://web.test',
      corsOrigin: 'http://web.test',
    })
    const res = await guarded.request('/api/oauth/cloudflare/start', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'session=whatever',
        Origin: 'https://evil.example.com',
      },
      body: JSON.stringify({ org: TEST_ORG_SLUG }),
    })
    expect(res.status).toBe(403)
  })

  it('does not exist when no client is configured', async () => {
    const unconfigured = createTestApp()
    const res = await postStart(unconfigured, `org=${TEST_ORG_SLUG}`)
    expect(res.status).toBe(404)
  })

  it('adds a project-owned connection from the project page', async () => {
    stubCloudflare()
    const create = vi
      .spyOn(mockDb, 'createProjectConnection')
      .mockResolvedValue({ id: 'pc-1', name: 'Acme', isDefault: true })
    const location = await postStart(app, `org=${TEST_ORG_SLUG}&project=${TEST_PROJECT_SLUG}`)
    expect(location.status).toBe(200)
    const state = new URL(((await location.json()) as { url: string }).url).searchParams.get(
      'state',
    )!
    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    expect(res.status).toBe(302)
    const back = new URL(res.headers.get('location')!)
    expect(back.pathname).toBe(`/${TEST_ORG_SLUG}/${TEST_PROJECT_SLUG}/connections`)
    expect(back.searchParams.get('connected')).toBe('1')
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: TEST_PROJECT_ID,
        organizationId: TEST_ORG_ID,
        makeDefault: true,
        name: 'Acme',
      }),
    )
  })

  it('makes the account a workspace default when connected from that workspace', async () => {
    stubCloudflare()
    const create = vi
      .spyOn(mockDb, 'createProjectConnection')
      .mockResolvedValue({ id: 'pc-2', name: 'Acme', isDefault: false, workspaceName: 'Sales' })
    const setWorkspace = vi.spyOn(mockDb, 'setWorkspaceConnection')
    const location = await postStart(
      app,
      `org=${TEST_ORG_SLUG}&project=${TEST_PROJECT_SLUG}&workspaceId=${TEST_WORKSPACE_ID}`,
    )
    const state = new URL(((await location.json()) as { url: string }).url).searchParams.get(
      'state',
    )!
    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    expect(res.status).toBe(302)
    // The account and the workspace's pick of it are one write.
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: TEST_PROJECT_ID,
        makeDefault: false,
        forWorkspace: { workspaceId: TEST_WORKSPACE_ID, setBy: TEST_USER_ID },
      }),
    )
    expect(setWorkspace).not.toHaveBeenCalled()
    expect(recordedAuditEvents().map((e) => [e.event, e.detail])).toEqual([
      ['project_connection.create', expect.any(String)],
      ['workspace_connection.set', expect.stringContaining('Deploys to Acme')],
    ])
  })

  it('says whether OAuth is available', async () => {
    const configured = await app.request('/api/oauth/cloudflare/status')
    expect(await configured.json()).toEqual({ enabled: true })

    const unconfigured = createTestApp()
    const disabled = await unconfigured.request('/api/oauth/cloudflare/status')
    expect(await disabled.json()).toEqual({ enabled: false })
  })

  it('saves neither the account nor the pick when the workspace cannot take it', async () => {
    const fetchMock = stubCloudflare()
    // The unit wrote nothing: the workspace is no longer the project's.
    const create = vi.spyOn(mockDb, 'createProjectConnection').mockResolvedValue(null)
    const setWorkspace = vi.spyOn(mockDb, 'setWorkspaceConnection')
    const remove = vi.spyOn(mockDb, 'removeProjectConnection')
    const location = await postStart(
      app,
      `org=${TEST_ORG_SLUG}&project=${TEST_PROJECT_SLUG}&workspaceId=${TEST_WORKSPACE_ID}`,
    )
    const state = new URL(((await location.json()) as { url: string }).url).searchParams.get(
      'state',
    )!
    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    expect(res.status).toBe(302)
    const back = new URL(res.headers.get('location')!)
    expect(back.searchParams.get('oauth')).toBe('error')
    expect(back.searchParams.get('reason')).toBe('save')
    expect(create).toHaveBeenCalledTimes(1)
    // Nothing to undo, and nothing recorded as done.
    expect(setWorkspace).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(recordedAuditEvents()).toEqual([])
    // The grant that was not stored is withdrawn.
    expect(fetchMock.mock.calls.some(([url]) => String(url) === CONFIG.revokeUrl)).toBe(true)
  })

  it('re-authorizes an existing connection in place', async () => {
    const fetchMock = stubCloudflare()
    const update = vi.spyOn(mockDb, 'updateConnection')
    await mockDb.createConnection({
      id: 'c-reconnect',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      credentials: JSON.stringify({
        authKind: 'oauth',
        accountId: 'acct-1',
        apiToken: 'old-access',
        refreshToken: 'old-refresh',
        scopes: 'account-settings.read',
      }),
      name: 'Acme',
      token: { status: 'active', expiresAt: null, checkedAt: new Date().toISOString() },
    })

    const location = await postStart(app, `org=${TEST_ORG_SLUG}&connection=c-reconnect`)
    expect(location.status).toBe(200)
    const state = new URL(((await location.json()) as { url: string }).url).searchParams.get(
      'state',
    )!
    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    expect(res.status).toBe(302)
    const back = new URL(res.headers.get('location')!)
    expect(back.searchParams.get('connected')).toBe('1')

    const rows = (await mockDb.listConnections(TEST_ORG_ID)).data
    expect(rows).toHaveLength(1)
    expect(rows[0]?.id).toBe('c-reconnect')
    expect(rows[0]?.name).toBe('Acme')
    expect(rows[0]).toMatchObject({ authKind: 'oauth', accountSuffix: 'ct-1' })
    expect(
      JSON.parse((await mockDb.getProviderConnectionById('c-reconnect'))!.credentials),
    ).toMatchObject({
      authKind: 'oauth',
      apiToken: 'access-1',
      refreshToken: 'refresh-1',
    })
    const revoke = fetchMock.mock.calls.find(([url]) => String(url) === CONFIG.revokeUrl)
    expect(revoke).toBeDefined()
    const revokeBody = new URLSearchParams(String(revoke![1]?.body))
    expect(revokeBody.get('token')).toBe('old-refresh')
    expect(revokeBody.get('token_type_hint')).toBe('refresh_token')
    // Written only over the row that was read, with its old token's warnings taken back in the same unit.
    expect(update).toHaveBeenCalledWith(
      'c-reconnect',
      expect.objectContaining({
        organizationId: TEST_ORG_ID,
        expectedUpdatedAt: expect.any(String),
        clearNotices: [
          'connection.token_expiring:c-reconnect:',
          'connection.token_invalid:c-reconnect:',
        ],
      }),
    )
  })

  // sc-647: credentials that can't be read name no account, so any authorized account was taken, and the
  // Workers still deployed there were left for take downs to look for elsewhere. The start refuses such a
  // row (it reads as a pasted token); this is the callback's own check, for one sealed meanwhile.
  it('won’t reconnect a deployed connection whose saved account can’t be told', async () => {
    stubCloudflare()
    const update = vi.spyOn(mockDb, 'updateConnection')
    await mockDb.createConnection({
      id: 'c-reconnect',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      credentials: JSON.stringify({
        authKind: 'oauth',
        accountId: 'acct-1',
        apiToken: 'old-access',
        refreshToken: 'old-refresh',
      }),
      name: 'Acme',
      token: { status: 'active', expiresAt: null, checkedAt: new Date().toISOString() },
    })
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Sync',
    })
    await mockDb.createDeployment({
      id: 'dep-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'c-reconnect',
      serviceName: 'svc',
      status: 'success',
    })
    const location = await postStart(app, `org=${TEST_ORG_SLUG}&connection=c-reconnect`)
    const state = new URL(((await location.json()) as { url: string }).url).searchParams.get(
      'state',
    )!
    patchStoredConnection('c-reconnect', { credentials: 'v1:sealed-under-another-key' })
    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    const back = new URL(res.headers.get('location')!)
    expect(back.searchParams.get('oauth')).toBe('error')
    expect(back.searchParams.get('reason')).toBe('save')
    expect(update).toHaveBeenCalledWith(
      'c-reconnect',
      expect.objectContaining({ unlessDeployed: true }),
    )
    expect((await mockDb.getProviderConnectionById('c-reconnect'))!.credentials).toBe(
      'v1:sealed-under-another-key',
    )
  })

  it('saves nothing over a connection that changed while the person was signing in', async () => {
    const fetchMock = stubCloudflare()
    await mockDb.createConnection({
      id: 'c-reconnect',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      credentials: JSON.stringify({
        authKind: 'oauth',
        accountId: 'acct-1',
        apiToken: 'old-access',
        refreshToken: 'old-refresh',
      }),
      name: 'Acme',
      token: { status: 'active', expiresAt: null, checkedAt: new Date().toISOString() },
    })
    const location = await postStart(app, `org=${TEST_ORG_SLUG}&connection=c-reconnect`)
    const state = new URL(((await location.json()) as { url: string }).url).searchParams.get(
      'state',
    )!
    // Another reconnect lands between this callback's read and its write.
    const realRead = mockDb.getProviderConnectionById.bind(mockDb)
    vi.spyOn(mockDb, 'getProviderConnectionById').mockImplementation(async (id, organizationId) => {
      const read = await realRead(id, organizationId)
      if (read) {
        patchStoredConnection(id, {
          credentials: JSON.stringify({
            authKind: 'oauth',
            accountId: 'acct-1',
            apiToken: 'newer-access',
            refreshToken: 'newer-refresh',
          }),
          updatedAt: '2031-01-01T00:00:00.000Z',
        })
      }
      return read
    })
    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    const back = new URL(res.headers.get('location')!)
    expect(back.searchParams.get('oauth')).toBe('error')
    expect(back.searchParams.get('reason')).toBe('save')
    const [row] = (await mockDb.listConnections(TEST_ORG_ID)).data
    expect(
      JSON.parse((await mockDb.getProviderConnectionById(row!.id))!.credentials),
    ).toMatchObject({ refreshToken: 'newer-refresh' })
    // The grant the row now holds is left alone; only the one just issued is withdrawn.
    const revoked = fetchMock.mock.calls
      .filter(([url]) => String(url) === CONFIG.revokeUrl)
      .map(([, init]) => new URLSearchParams(String(init?.body)).get('token'))
    expect(revoked).toEqual(['refresh-1'])
  })

  it('re-authorizes a project connection without creating another', async () => {
    const fetchMock = stubCloudflare()
    const projectConnection = {
      id: 'pc-1',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      name: 'Acme',
      credentials: JSON.stringify({
        authKind: 'oauth',
        accountId: 'acct-1',
        apiToken: 'old-access',
        refreshToken: 'old-refresh',
      }),
      projectId: TEST_PROJECT_ID,
      allProjects: true,
      tokenStatus: 'active',
      tokenExpiresAt: null,
      tokenCheckedAt: new Date().toISOString(),
      accountSuffix: 'ct-1',
      accountId: 'acct-1',
      authKind: 'oauth',
      canDeploy: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    vi.spyOn(mockDb, 'getProviderConnectionById').mockResolvedValue(projectConnection)
    // The callback reads it again as the project's own.
    const owned = vi.spyOn(mockDb, 'getProjectOwnedConnection').mockResolvedValue(projectConnection)
    const update = vi.spyOn(mockDb, 'updateConnection').mockResolvedValue({
      ...projectConnection,
      projects: [],
      deployments: { count: 0, lastAt: null },
      createdByName: null,
      hiddenProjects: 0,
    } as never)
    const createProject = vi.spyOn(mockDb, 'createProjectConnection')

    const location = await postStart(
      app,
      `org=${TEST_ORG_SLUG}&project=${TEST_PROJECT_SLUG}&connection=pc-1`,
    )
    const state = new URL(((await location.json()) as { url: string }).url).searchParams.get(
      'state',
    )!
    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    expect(res.status).toBe(302)
    expect(owned).toHaveBeenCalledWith('pc-1', TEST_PROJECT_ID)
    expect(update).toHaveBeenCalledWith(
      'pc-1',
      expect.objectContaining({
        credentials: expect.any(String),
        ownedBy: TEST_PROJECT_ID,
        expectedUpdatedAt: projectConnection.updatedAt,
      }),
    )
    expect(createProject).not.toHaveBeenCalled()
    const revoke = fetchMock.mock.calls.find(([url]) => String(url) === CONFIG.revokeUrl)
    expect(new URLSearchParams(String(revoke![1]?.body)).get('token')).toBe('old-refresh')
  })

  it('refuses a callback whose authorization is older than the state TTL', async () => {
    stubCloudflare()
    vi.useFakeTimers({ now: Date.now() })
    const location = await postStart(app, `org=${TEST_ORG_SLUG}`)
    const state = new URL(((await location.json()) as { url: string }).url).searchParams.get(
      'state',
    )!
    vi.setSystemTime(Date.now() + 11 * 60_000)
    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    expect(res.status).toBe(400)
    vi.useRealTimers()
  })

  it('refuses token replacement on an OAuth connection', async () => {
    await mockDb.createConnection({
      id: 'c-oauth',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      credentials: JSON.stringify({
        authKind: 'oauth',
        accountId: 'acct-1',
        apiToken: 'at',
        refreshToken: 'rt',
      }),
      name: 'Acme',
    })
    const res = await app.request(`/api/connections/c-oauth?organizationId=${TEST_ORG_ID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credentials: { apiToken: 'new-token' } }),
    })
    expect(res.status).toBe(400)
  })

  it('refuses to re-authorize another provider’s connection, and sends Cloudflare nothing', async () => {
    // The callback would write Cloudflare credentials onto the row and post
    // its old refresh token to Cloudflare's revoke endpoint.
    const fetchMock = stubCloudflare()
    await mockDb.createConnection({
      id: 'c-other',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'another-cloud',
      credentials: JSON.stringify({ authKind: 'oauth', refreshToken: 'theirs' }),
      name: 'Elsewhere',
    })
    const res = await postStart(app, `org=${TEST_ORG_SLUG}&connection=c-other`)
    expect(res.status).toBe(404)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses to re-authorize an API-token connection', async () => {
    await mockDb.createConnection({
      id: 'c-token',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      credentials: JSON.stringify({ accountId: 'acct-1', apiToken: 'tok' }),
      name: 'Acme',
    })
    const res = await postStart(app, `org=${TEST_ORG_SLUG}&connection=c-token`)
    expect(res.status).toBe(400)
  })

  it('revokes a project-owned OAuth grant when the project account is deleted', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      expect(String(input)).toBe(CONFIG.revokeUrl)
      return new Response(null, { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const removal = {
      owned: true,
      name: 'Acme',
      blockedBy: [],
      blockedElsewhere: 0,
      fixed: false,
      wasDefault: false,
      workspacesCleared: 0,
    }
    // The removal hands back the row it deleted: nothing is read beforehand.
    const before = vi.spyOn(mockDb, 'getProjectOwnedConnection')
    const remove = vi.spyOn(mockDb, 'removeProjectConnection').mockResolvedValue({
      ...removal,
      deleted: {
        id: 'pc-oauth',
        provider: 'cloudflare',
        name: 'Acme',
        credentials: JSON.stringify({
          authKind: 'oauth',
          accountId: 'acct-1',
          apiToken: 'at',
          refreshToken: 'rt',
        }),
      },
    })

    const res = await app.request(
      `/api/projects/${TEST_PROJECT_ID}/connections/pc-oauth?organizationId=${TEST_ORG_ID}`,
      { method: 'DELETE' },
    )
    expect(res.status).toBe(200)
    expect(before).not.toHaveBeenCalled()
    const body = new URLSearchParams(String(fetchMock.mock.calls[0]![1]?.body))
    expect(body.get('token')).toBe('rt')
    expect(body.get('token_type_hint')).toBe('refresh_token')
    expect(JSON.stringify(await res.json())).not.toContain('rt')

    // A removal that deleted nothing (blocked, or an added account taken off) withdraws nothing.
    fetchMock.mockClear()
    remove.mockResolvedValue({ ...removal, owned: false })
    await app.request(
      `/api/projects/${TEST_PROJECT_ID}/connections/pc-oauth?organizationId=${TEST_ORG_ID}`,
      { method: 'DELETE' },
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses token replacement on a project OAuth account', async () => {
    vi.spyOn(mockDb, 'getProjectOwnedConnection').mockResolvedValue({
      id: 'pc-oauth',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      name: 'Acme',
      credentials: JSON.stringify({
        authKind: 'oauth',
        accountId: 'acct-1',
        apiToken: 'at',
        refreshToken: 'rt',
      }),
      projectId: TEST_PROJECT_ID,
      allProjects: true,
      tokenStatus: 'active',
      tokenExpiresAt: null,
      tokenCheckedAt: null,
      accountSuffix: 'ct-1',
      accountId: 'acct-1',
      authKind: 'oauth',
      canDeploy: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
    const res = await app.request(
      `/api/projects/${TEST_PROJECT_ID}/connections/pc-oauth?organizationId=${TEST_ORG_ID}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'new-token' }),
      },
    )
    expect(res.status).toBe(400)
  })

  it('flags an OAuth grant that has no Workers deploy scope', async () => {
    await mockDb.createConnection({
      id: 'c-read-only',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      ...storable('cloudflare', {
        authKind: 'oauth',
        accountId: 'acct-1',
        apiToken: 'at',
        scopes: 'account-settings.read',
      }),
      name: 'Acme read-only',
    })
    const res = await app.request(`/api/connections?organizationId=${TEST_ORG_ID}`)
    const summary = (await res.json()).data[0]
    expect(summary.canDeploy).toBe(false)
  })

  it('revokes the OAuth grant when the connection is deleted', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await mockDb.createConnection({
      id: 'c-oauth',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      credentials: JSON.stringify({
        authKind: 'oauth',
        accountId: 'acct-1',
        apiToken: 'at',
        refreshToken: 'rt',
      }),
      name: 'Acme',
      token: { status: 'active', expiresAt: null, checkedAt: new Date().toISOString() },
    })

    const res = await app.request(`/api/connections/c-oauth?organizationId=${TEST_ORG_ID}`, {
      method: 'DELETE',
    })
    expect(res.status).toBe(200)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toBe(CONFIG.revokeUrl)
    expect(new URLSearchParams(String(init?.body)).get('token')).toBe('rt')
  })
})

describe('Cloudflare OAuth return path', () => {
  beforeEach(() => resetStore())
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  async function callbackFrom(app: ReturnType<typeof createTestApp>, query: string) {
    const started = await postStart(app, query)
    expect(started.status).toBe(200)
    const state = new URL(((await started.json()) as { url: string }).url).searchParams.get(
      'state',
    )!
    const res = await app.request(
      `/api/oauth/cloudflare/callback?code=code-1&state=${encodeURIComponent(state)}`,
    )
    expect(res.status).toBe(302)
    return new URL(res.headers.get('location')!)
  }

  it('lands on the page the instance names, with the result as its query', async () => {
    stubCloudflare()
    const app = createTestApp({
      cloudflareOAuth: CONFIG,
      webUrl: 'http://web.test/',
      oauthReturnPath: '/{org}/integrations',
    })
    const back = await callbackFrom(app, `org=${TEST_ORG_SLUG}`)
    expect(back.origin).toBe('http://web.test')
    expect(back.pathname).toBe(`/${TEST_ORG_SLUG}/integrations`)
    expect(back.searchParams.get('oauth')).toBe('ok')
    expect(back.searchParams.get('connected')).toBe('1')
  })

  it('lands there for a project’s flow too, when the path names no {project}', async () => {
    stubCloudflare()
    vi.spyOn(mockDb, 'createProjectConnection').mockResolvedValue({
      id: 'pc-1',
      name: 'Acme',
      isDefault: true,
    } as never)
    const app = createTestApp({
      cloudflareOAuth: CONFIG,
      webUrl: 'http://web.test',
      oauthReturnPath: '/{org}/integrations',
    })
    const back = await callbackFrom(app, `org=${TEST_ORG_SLUG}&project=${TEST_PROJECT_SLUG}`)
    expect(back.pathname).toBe(`/${TEST_ORG_SLUG}/integrations`)
  })

  it('refuses at startup a return path that could leave the web app', () => {
    for (const bad of ['//evil.test/{org}', 'https://evil.test/{org}', '/\\evil/{org}']) {
      expect(() =>
        createTestApp({ cloudflareOAuth: CONFIG, webUrl: 'http://web.test', oauthReturnPath: bad }),
      ).toThrow(/OAuth return path .* is not valid/)
    }
  })
})

describe('Cloudflare OAuth with connections.ownAccounts switched off', () => {
  let app: ReturnType<typeof createTestApp>

  beforeEach(() => {
    resetStore()
    app = createTestApp({
      cloudflareOAuth: CONFIG,
      webUrl: 'http://web.test',
      disabledFeatures: ['connections.ownAccounts'],
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reports OAuth unavailable, even with a client configured', async () => {
    const res = await app.request('/api/oauth/cloudflare/status')
    expect(await res.json()).toEqual({ enabled: false })
  })

  it('refuses a start with the switch reason', async () => {
    const res = await postStart(app, `org=${TEST_ORG_SLUG}`)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({
      error: 'This instance doesn’t connect Cloudflare accounts of your own.',
    })
  })

  it('refuses a malformed start before validating it', async () => {
    const res = await postStart(app, '')
    expect(res.status).toBe(403)
  })

  it('refuses a callback before reading its state, so a pending flow lands nothing', async () => {
    const res = await app.request('/api/oauth/cloudflare/callback?code=c&state=nope')
    expect(res.status).toBe(403)
    expect(await res.text()).toContain('turned off on this server')
  })
})
