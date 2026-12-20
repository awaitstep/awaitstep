import { describe, expect, it } from 'vitest'
import { canDeployNow, connectionFacts, credentialError } from '../lib/connection-fields.js'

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

describe('connectionFacts', () => {
  const stored = (credentials: Record<string, string>) => ({
    accountId: 'a'.repeat(28) + 'f00d',
    apiToken: 'token',
    ...credentials,
  })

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
  ] as const)('says whether %s can deploy', (_name, provider, credentials, expected) => {
    expect(connectionFacts(provider, stored(credentials)).canDeploy).toBe(expected)
  })

  // The whole id is kept for the lock rule (one account, any connection to it); lists show the suffix only.
  it('keeps the account id and its last four characters and how it was granted, never the token', () => {
    expect(connectionFacts('cloudflare', stored({}))).toEqual({
      accountId: 'a'.repeat(28) + 'f00d',
      accountSuffix: 'f00d',
      authKind: 'api-token',
      canDeploy: true,
    })
    expect(connectionFacts('cloudflare', stored({ authKind: 'oauth' })).authKind).toBe('oauth')
  })

  // Cloudflare takes an account id in either case: two connections to one account match whichever was typed.
  it('keeps the account id in lower case', () => {
    expect(connectionFacts('cloudflare', stored({ accountId: 'A'.repeat(32) })).accountId).toBe(
      'a'.repeat(32),
    )
  })

  it('names no account for credentials that could not be read', () => {
    expect(connectionFacts('cloudflare', {})).toEqual({
      accountId: null,
      accountSuffix: null,
      authKind: 'api-token',
      canDeploy: true,
    })
  })

  it('lets a listed account of a provider this instance no longer knows deploy, whatever was stored', () => {
    expect(canDeployNow({ provider: 'gone-provider', canDeploy: false })).toBe(true)
    expect(canDeployNow({ provider: 'cloudflare', canDeploy: false })).toBe(false)
  })
})
