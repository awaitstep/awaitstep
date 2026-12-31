import { describe, it, expect, afterEach } from 'vitest'
import type { ExtensionsPackage } from '../types.js'

const { createWorker, publicRunUrlFrom, workerAppOptions } = await import('../entry/worker-app.js')
const { hasProvider, providerIds, useExtensionProviders } =
  await import('../lib/provider-registry.js')

describe('createWorker', () => {
  it('refuses a malformed set of extensions when the module loads, not per request', () => {
    expect(() => createWorker({ extensions: [{ id: 'Bad' }] })).toThrow(/not valid/)
    expect(() => createWorker({ extensions: [{ id: 'a' }, { id: 'a' }] })).toThrow(/twice/)
  })

  it('refuses an unknown switch when the module loads', () => {
    expect(() => createWorker({ disabled: ['playgrond' as 'playground'] })).toThrow(
      /Unknown feature switch "playgrond"/,
    )
  })

  it('takes the extensions package’s export as it is, its switches reaching the app', () => {
    // One shape for the dev server and the Worker: `createWorker(pkg)` must not drop `disabled`.
    const pkg: ExtensionsPackage = {
      extensions: [{ id: 'a' }],
      disabled: ['connections.apiTokens', 'playground'],
    }
    expect(workerAppOptions(pkg)).toEqual({
      extensions: [{ id: 'a' }],
      disabledFeatures: ['playground', 'connections.apiTokens'],
    })
    expect(Object.keys(createWorker(pkg))).toEqual(['fetch', 'scheduled'])
    expect(workerAppOptions({})).toEqual({ extensions: [], disabledFeatures: [] })
  })

  it('hands the app what the package replaces of the Assistant and offers agent apps', () => {
    const assistant = { instructions: 'Deploys need no account.', limits: { rounds: 5 } }
    const agentApps = { edition: ['Deploys need no account.'] }
    expect(workerAppOptions({ assistant, agentApps })).toEqual({
      extensions: [],
      disabledFeatures: [],
      assistant,
      agentApps,
    })
  })

  it('passes the OAuth return path on, and refuses one that could leave the web app', () => {
    expect(workerAppOptions({ oauthReturnPath: '/{org}/integrations' })).toEqual({
      extensions: [],
      disabledFeatures: [],
      oauthReturnPath: '/{org}/integrations',
    })
    expect(() => createWorker({ oauthReturnPath: 'https://evil.test/{org}' })).toThrow(
      /is not valid/,
    )
  })
})

describe('publicRunUrlFrom', () => {
  it('lets the deployment set its own run address over the package’s, checked', () => {
    expect(publicRunUrlFrom({ PUBLIC_RUN_URL: 'https://stg-run.example.test/run/' })).toEqual({
      publicRunUrl: 'https://stg-run.example.test/run',
    })
    expect(publicRunUrlFrom({})).toEqual({})
    expect(publicRunUrlFrom({ PUBLIC_RUN_URL: '' })).toEqual({})
    expect(() => publicRunUrlFrom({ PUBLIC_RUN_URL: 'stg-run' })).toThrow(/absolute URL/)
  })
})

describe('createWorker providers', () => {
  afterEach(() => useExtensionProviders([]))

  it('installs the extensions’ providers when the module loads, before any request', () => {
    // The cron handler resolves providers without ever building the app.
    createWorker({
      extensions: [
        {
          id: 'acme-ext',
          providers: { 'test-provider': () => ({ name: 'test-provider' }) as never },
        },
      ],
    })
    expect(hasProvider('test-provider')).toBe(true)
    expect(providerIds()).toEqual(['cloudflare', 'test-provider'])
  })

  it('refuses a provider id that is built in when the module loads', () => {
    expect(() =>
      createWorker({
        extensions: [{ id: 'clash', providers: { cloudflare: () => ({}) as never } }],
      }),
    ).toThrow('Provider id "cloudflare" (extension "clash") is already a built-in provider.')
  })
})
