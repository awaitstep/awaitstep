import { beforeEach, describe, expect, it } from 'vitest'
import { RegistryBundleError, type RemoteNodeRegistry } from '../lib/remote-node-registry.js'
import type { NodeBundle } from '@awaitstep/ir'
import { createTestApp, resetStore, TEST_ORG_ID } from './helpers.js'

const NAMES = ['Alpha', 'Bravo', 'Charlie', 'Delta']

const registry: RemoteNodeRegistry = {
  async getIndex() {
    return {
      version: 1,
      generatedAt: '2026-01-01T00:00:00Z',
      nodes: NAMES.map((name) => ({
        id: name.toLowerCase(),
        name,
        description: `${name} node`,
        category: name === 'Alpha' ? 'AI' : 'Data',
        tags: [],
        author: 'awaitstep',
        license: 'Apache-2.0',
        providers: ['cloudflare'],
        latest: '1.0.0',
        versions: [{ version: '1.0.0', checksum: 'x', publishedAt: '2026-01-01T00:00:00Z' }],
      })),
    }
  },
  async getNodeBundle(nodeId) {
    return {
      definition: {
        id: nodeId,
        name: nodeId,
        version: '1.0.0',
        description: '',
        category: 'Data',
        author: 'awaitstep',
        license: 'Apache-2.0',
        configSchema: {},
        outputSchema: {},
        providers: ['cloudflare'],
      },
      templates: { cloudflare: 'export default async function() { return {} }' },
      bundledAt: '2026-01-01T00:00:00Z',
      checksum: 'sha256:' + 'a'.repeat(64),
    } satisfies NodeBundle
  },
}

const url = (path: string) =>
  `/api/org-page/marketplace/${path}${path.includes('?') ? '&' : '?'}organizationId=${TEST_ORG_ID}`

describe('the marketplace’s page sections', () => {
  let app: ReturnType<typeof createTestApp>

  beforeEach(async () => {
    resetStore()
    app = createTestApp({ remoteNodeRegistry: registry })
    await app.request(`/api/marketplace/install?organizationId=${TEST_ORG_ID}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeId: 'bravo' }),
    })
  })

  it('answers the filter bar with counts and categories only', async () => {
    const res = await app.request(url('filters'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      counts: { all: 4, installed: 1, available: 3 },
      categories: [
        { name: 'AI', count: 1 },
        { name: 'Data', count: 3 },
      ],
      chosenRegistry: null,
    })
  })

  it('pages a section by name, filtered on the server', async () => {
    const first = await (await app.request(url('nodes?section=available&limit=2'))).json()
    expect(first.data.map((n: { name: string }) => n.name)).toEqual(['Alpha', 'Charlie'])
    const next = await (
      await app.request(
        url(`nodes?section=available&limit=2&cursor=${encodeURIComponent(first.nextCursor)}`),
      )
    ).json()
    expect(next).toEqual({ data: [expect.objectContaining({ name: 'Delta' })], nextCursor: null })

    const installed = await (await app.request(url('nodes?section=installed'))).json()
    expect(installed.data.map((n: { id: string }) => n.id)).toEqual(['bravo'])
    const ai = await (await app.request(url('nodes?section=available&category=AI'))).json()
    expect(ai.data.map((n: { id: string }) => n.id)).toEqual(['alpha'])
    const found = await (await app.request(url('nodes?section=available&q=del'))).json()
    expect(found.data.map((n: { id: string }) => n.id)).toEqual(['delta'])
  })

  it.each([
    ['nodes?section=everything', 422],
    ['nodes?section=available&cursor=nope', 422],
    ['nodes', 422],
  ])('refuses %s', async (path, status) => {
    expect((await app.request(url(path))).status).toBe(status)
  })

  it.each(['filters', 'nodes?section=available'])(
    'answers %s with 503 and the reason when the registry can’t be reached',
    async (path) => {
      app = createTestApp({
        remoteNodeRegistry: {
          async getIndex() {
            throw new RegistryBundleError('Couldn’t reach the node registry.', 'fetch failed')
          },
          getNodeBundle: registry.getNodeBundle,
        },
      })
      const res = await app.request(url(path))
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual({ error: 'Couldn’t reach the node registry.' })
    },
  )
})
