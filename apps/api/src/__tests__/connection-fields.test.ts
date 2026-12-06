import { describe, expect, it } from 'vitest'
import { canDeployOf, credentialError } from '../lib/connection-fields.js'

describe('credentialError', () => {
  it('refuses an unknown provider rather than skipping the shape check', () => {
    expect(credentialError('constructor', {})).toEqual({
      field: 'provider',
      error: 'Unsupported provider: constructor',
    })
  })

  it('uses the registered provider validator', () => {
    expect(credentialError('cloudflare', { accountId: 'nope' })).toMatchObject({
      field: 'accountId',
    })
    expect(credentialError('cloudflare', { accountId: 'a'.repeat(32) })).toBeNull()
  })
})

describe('canDeployOf', () => {
  const stored = (credentials: Record<string, string>) =>
    JSON.stringify({ accountId: 'a'.repeat(32), apiToken: 'token', ...credentials })

  it.each([
    ['an API token', 'cloudflare', {}, true],
    [
      'an OAuth grant with the Workers admin scope',
      'cloudflare',
      { authKind: 'oauth', scopes: 'account:read workers-scripts.admin' },
      true,
    ],
    [
      'an OAuth grant that can only edit Workers',
      'cloudflare',
      { authKind: 'oauth', scopes: 'account:read workers-scripts.edit' },
      false,
    ],
    [
      'an OAuth grant stored before its scopes were kept',
      'cloudflare',
      { authKind: 'oauth' },
      true,
    ],
    ['an OAuth grant with blank scopes', 'cloudflare', { authKind: 'oauth', scopes: '  ' }, true],
    // Cloudflare's scope rule is Cloudflare's: it is not applied to a row of a provider this instance does not know.
    [
      'a provider that is not registered',
      'gone-provider',
      { authKind: 'oauth', scopes: 'workers-scripts.edit' },
      true,
    ],
  ] as const)('%s', (_name, provider, credentials, expected) => {
    expect(canDeployOf(provider, stored(credentials))).toBe(expected)
  })

  it('does not throw on credentials that do not parse', () => {
    expect(canDeployOf('cloudflare', 'not json')).toBe(true)
  })
})
