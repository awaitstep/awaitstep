import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from 'hono'
import type { AppEnv } from '../types.js'
import type { CloudflareOAuthRuntime } from '../lib/cloudflare-oauth-config.js'
import { revokeConnectionGrant } from '../lib/connection-oauth.js'

const CONFIG: CloudflareOAuthRuntime = {
  stub: false,
  clientId: 'client-id',
  clientSecret: 'client-secret',
  authorizeUrl: 'https://cf.test/oauth2/auth',
  tokenUrl: 'https://cf.test/oauth2/token',
  revokeUrl: 'https://cf.test/oauth2/revoke',
  apiBaseUrl: 'https://cf.test/client/v4',
  redirectUri: 'http://api.test/api/oauth/cloudflare/callback',
  scopes: ['account-settings.read'],
}

function context(config: CloudflareOAuthRuntime | undefined): Context<AppEnv> {
  return { get: (key: string) => (key === 'cloudflareOAuth' ? config : undefined) } as never
}

function oauthConnection(provider: string) {
  return {
    id: 'conn-1',
    provider,
    credentials: JSON.stringify({ authKind: 'oauth', apiToken: 'access', refreshToken: 'refresh' }),
  }
}

function stubFetch() {
  const mock = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }))
  vi.stubGlobal('fetch', mock)
  return mock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('revokeConnectionGrant', () => {
  it('withdraws a Cloudflare OAuth grant by its refresh token', async () => {
    const fetchMock = stubFetch()
    await revokeConnectionGrant(context(CONFIG), oauthConnection('cloudflare'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0]![0])).toBe(CONFIG.revokeUrl)
    expect(new URLSearchParams(String(fetchMock.mock.calls[0]![1]?.body)).get('token')).toBe(
      'refresh',
    )
  })

  it('never sends another provider’s OAuth token to Cloudflare', async () => {
    const fetchMock = stubFetch()
    await revokeConnectionGrant(context(CONFIG), oauthConnection('another-cloud'))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('has nothing to revoke for an API token', async () => {
    const fetchMock = stubFetch()
    await revokeConnectionGrant(context(CONFIG), {
      id: 'conn-1',
      provider: 'cloudflare',
      credentials: JSON.stringify({ apiToken: 'token' }),
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
