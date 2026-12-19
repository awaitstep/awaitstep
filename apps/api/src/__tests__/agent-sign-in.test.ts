import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { presetPermissions, type KeyPermissions } from '@awaitstep/ir'
import {
  createTestApp,
  resetStore,
  mockDb,
  recordedAuditEvents,
  TEST_USER_ID,
  TEST_ORG_ID,
  TEST_ORG_SLUG,
} from './helpers.js'
import { hashApiKey } from '../lib/api-key-hash.js'
import { agentSignInBlocked, fetchClientMetadataByName } from '../mcp/agent-sign-in.js'
import { MCP_SIGN_IN } from '../mcp/server.js'
import type { AppDeps } from '../app.js'

// Agent apps (MCP clients) sign in through OAuth: a grant is a key row with
// no secret, reached from the app's token. These tests hold what a grant may
// do, when it stops, and that the instance can switch agents off.

const CLIENT_ID = 'https://agent.example/client.json'
const AGENT_TOKEN = 'agent-access-token'
const CHALLENGE = 'Bearer resource_metadata="https://app.example/.well-known/x"'

/** Reads a token the way the real verifier does: only `AGENT_TOKEN`, as the given grant. */
function agentDeps(grantId: string): NonNullable<AppDeps['mcp']> {
  return {
    resource: 'https://app.example/api/mcp',
    tokens: async (request) =>
      request.headers.get('authorization') === `Bearer ${AGENT_TOKEN}`
        ? { grantId, clientId: CLIENT_ID }
        : null,
    challenge: async () => CHALLENGE,
  }
}

async function seedGrant(
  id: string,
  permissions: KeyPermissions = presetPermissions('organization', 'read'),
  expiresAt = new Date(Date.now() + 60_000).toISOString(),
) {
  await mockDb.createApiKey({
    id,
    level: 'organization',
    organizationId: TEST_ORG_ID,
    createdBy: TEST_USER_ID,
    name: 'Agent (agent app)',
    keyHash: await hashApiKey(`ask_${id}`),
    keyPrefix: 'ask_xxxx',
    scopes: '[]',
    permissions: JSON.stringify(permissions),
    expiresAt,
    oauth: { clientId: CLIENT_ID, sessionId: 'session-1' },
  })
}

const MCP_HEADERS = {
  authorization: `Bearer ${AGENT_TOKEN}`,
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
}

function listTools(app: ReturnType<typeof createTestApp>, headers: Record<string, string>) {
  return app.request('/api/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  })
}

beforeEach(() => {
  resetStore()
})

describe('agentSignInBlocked', () => {
  it.each([
    ['https://awaitstep.example', [], null],
    ['http://localhost:3000', [], null],
    ['http://127.0.0.1:8080', [], null],
    ['http://192.168.1.20:3000', [], 'HTTPS'],
    ['http://awaitstep.lan', [], 'HTTPS'],
    ['https://awaitstep.example', ['awaitstep.example'], null],
    ['https://awaitstep.example', ['tunnel.example.dev'], 'one fixed address'],
  ])('%s with hosts %j → %s', (baseURL, hosts, refusal) => {
    const reason = agentSignInBlocked(baseURL, hosts)
    if (refusal === null) expect(reason).toBeNull()
    else expect(reason).toContain(refusal)
  })
})

describe('fetchClientMetadataByName', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['http://agent.example/client.json', 'HTTPS'],
    ['https://10.0.0.5/client.json', 'public host name'],
    ['https://127.0.0.1/client.json', 'public host name'],
    ['https://[::1]/client.json', 'public host name'],
    ['https://8.8.8.8/client.json', 'public host name'],
    ['https://localhost/client.json', 'public host name'],
    ['https://metadata.google.internal/computeMetadata', 'public host name'],
  ])('refuses %s before any request', async (url, reason) => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    await expect(fetchClientMetadataByName(url)).rejects.toThrow(reason)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('reads a public name without following redirects', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', fetchSpy)
    await fetchClientMetadataByName(CLIENT_ID)
    expect(fetchSpy).toHaveBeenCalledWith(expect.any(Request), { redirect: 'manual' })
  })
})

describe('the MCP endpoint', () => {
  it('lists the read-only tools for a live grant', async () => {
    await seedGrant('grant-1')
    const app = createTestApp({ mcp: agentDeps('grant-1') })
    const res = await listTools(app, MCP_HEADERS)
    expect(res.status).toBe(200)
    const text = await res.text()
    for (const name of ['whoami', 'list_workflows', 'get_workflow']) expect(text).toContain(name)
    expect(text).not.toContain('rename_workflow')
  })

  it('runs a tool as the grant, through the API’s own checks', async () => {
    await seedGrant('grant-1')
    const app = createTestApp({ mcp: agentDeps('grant-1') })
    const res = await app.request('/api/mcp', {
      method: 'POST',
      headers: MCP_HEADERS,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'list_workflows', arguments: {} },
      }),
    })
    expect(res.status).toBe(200)
    // An organization grant reaches no workflows: the API's refusal comes back as the tool's error.
    const text = await res.text()
    expect(text).toContain('isError')
    expect(text).toContain('HTTP 403')
  })

  it.each(['revoked', 'expired'])(
    'answers 401 with the sign-in challenge once the grant is %s',
    async (state) => {
      const past = new Date(Date.now() - 1000).toISOString()
      await seedGrant('grant-1', undefined, state === 'expired' ? past : undefined)
      if (state === 'revoked')
        await mockDb.revokeApiKey('grant-1', { level: 'organization', organizationId: TEST_ORG_ID })
      const app = createTestApp({ mcp: agentDeps('grant-1') })
      const res = await listTools(app, MCP_HEADERS)
      expect(res.status).toBe(401)
      expect(res.headers.get('www-authenticate')).toBe(CHALLENGE)
    },
  )

  it('refuses an API key: only an agent app’s token opens it', async () => {
    const raw = 'ask_plain-org-key'
    await mockDb.createApiKey({
      id: 'org-key',
      level: 'organization',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      name: 'org key',
      keyHash: await hashApiKey(raw),
      keyPrefix: raw.slice(0, 8),
      scopes: '[]',
      permissions: JSON.stringify(presetPermissions('organization', 'full')),
      expiresAt: null,
    })
    const app = createTestApp({ mcp: agentDeps('grant-1') })
    const res = await listTools(app, { ...MCP_HEADERS, authorization: `Bearer ${raw}` })
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBe(CHALLENGE)
  })

  it('never opens a grant with the secret its row was minted with', async () => {
    await seedGrant('grant-1')
    const app = createTestApp({ mcp: agentDeps('grant-1') })
    const res = await app.request('/api/workflows', {
      headers: { authorization: 'Bearer ask_grant-1' },
    })
    expect(res.status).toBe(401)
  })

  it.each(['GET', 'DELETE'])(
    'answers %s with 405: it keeps no stream or session',
    async (method) => {
      const app = createTestApp({ mcp: agentDeps('grant-1') })
      const res = await app.request('/api/mcp', { method, headers: MCP_HEADERS })
      expect(res.status).toBe(405)
      expect(res.headers.get('allow')).toBe('POST')
    },
  )

  it('tells an app with no token to sign in, not to use an API key', async () => {
    const app = createTestApp({ mcp: agentDeps('grant-1') })
    const { authorization: _none, ...anonymous } = MCP_HEADERS
    const res = await listTools(app, anonymous)
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBe(CHALLENGE)
    expect(await res.json()).toEqual({ error: MCP_SIGN_IN })
  })

  it('is not served, and asks no app to sign in, where agents are not set up', async () => {
    const app = createTestApp()
    const res = await listTools(app, MCP_HEADERS)
    expect(res.ok).toBe(false)
    expect(res.headers.get('www-authenticate')).toBeNull()
  })
})

describe('the agents switch', () => {
  it('turns the endpoint, its discovery and the sign-in server’s agent paths off', async () => {
    await seedGrant('grant-1')
    const app = createTestApp({ mcp: agentDeps('grant-1'), disabledFeatures: ['agents'] })
    expect((await listTools(app, MCP_HEADERS)).status).toBe(404)
    for (const path of [
      '/.well-known/oauth-authorization-server/api/auth',
      '/.well-known/oauth-protected-resource/api/mcp',
      '/api/auth/oauth2/authorize',
      '/api/auth/oauth2/token',
      '/api/auth/jwks',
    ]) {
      expect((await app.request(path)).status, path).toBe(404)
    }
  })

  it('cuts off connected apps on every route', async () => {
    await seedGrant('grant-1')
    const app = createTestApp({ mcp: agentDeps('grant-1'), disabledFeatures: ['agents'] })
    const res = await app.request('/api/workflows', {
      headers: { authorization: `Bearer ${AGENT_TOKEN}` },
    })
    expect(res.status).toBe(401)
  })

  it('refuses the consent page’s reads and approvals', async () => {
    const app = createTestApp({ mcp: agentDeps('grant-1'), disabledFeatures: ['agents'] })
    const page = await app.request(
      `/api/api-keys/oauth-grant/page?org=${TEST_ORG_SLUG}&client_id=${encodeURIComponent(CLIENT_ID)}`,
    )
    expect(page.status).toBe(403)
    const approve = await app.request(`/api/api-keys/oauth-grant?org=${TEST_ORG_SLUG}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        level: 'organization',
        permissions: presetPermissions('organization', 'read'),
        clientId: CLIENT_ID,
      }),
    })
    expect(approve.status).toBe(403)
  })
})

describe('approving an agent app', () => {
  async function approve(app: ReturnType<typeof createTestApp>, permissions: KeyPermissions) {
    return app.request(`/api/api-keys/oauth-grant?org=${TEST_ORG_SLUG}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        level: 'organization',
        permissions,
        clientId: CLIENT_ID,
        clientName: 'Agent',
      }),
    })
  }

  it('replaces what the app had from this person, and logs both', async () => {
    await seedGrant('grant-old')
    // The new approval comes later: only older grants are replaced.
    await new Promise((resolve) => setTimeout(resolve, 5))
    const app = createTestApp({ mcp: agentDeps('grant-old') })
    const res = await approve(app, presetPermissions('organization', 'read'))
    expect(res.status).toBe(201)
    const { id } = (await res.json()) as { id: string }

    expect(await mockDb.getApiKeyAuthByOAuthGrant('grant-old', CLIENT_ID)).toBeNull()
    const fresh = await mockDb.getApiKeyAuthByOAuthGrant(id, CLIENT_ID)
    expect(fresh?.source).toBe('oauth')

    const events = recordedAuditEvents().map((e) => [e.event, e.organizationId])
    expect(events).toEqual(
      expect.arrayContaining([
        ['agent_app.connect', TEST_ORG_ID],
        ['agent_app.revoke', TEST_ORG_ID],
      ]),
    )
  })

  it('gives no secret that opens the grant as a key', async () => {
    const app = createTestApp({ mcp: agentDeps('none') })
    const res = await approve(app, presetPermissions('organization', 'read'))
    expect(await res.json()).toEqual({ id: expect.any(String) })
  })
})
