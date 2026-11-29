import { describe, expect, it } from 'vitest'
import type { OssFeature } from '@awaitstep/ir'
import { NEW_ACCOUNT_PROVIDERS, providerFormOn } from '../new-account/providers'

describe('providerFormOn', () => {
  const cloudflare = NEW_ACCOUNT_PROVIDERS.find((provider) => provider.id === 'cloudflare')!

  it.each<[string, OssFeature[], boolean]>([
    ['pasted tokens on: the token form is offered', [], true],
    [
      'pasted tokens switched off: only signing in with Cloudflare',
      ['connections.apiTokens'],
      false,
    ],
    ['another switch off: the token form stays', ['playground'], true],
  ])('%s', (_case, disabled, expected) => {
    expect(providerFormOn(cloudflare, disabled)).toBe(expected)
  })

  it('offers the form of a provider that needs no switch', () => {
    expect(providerFormOn({}, ['connections.apiTokens'])).toBe(true)
  })
})
