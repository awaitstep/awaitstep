import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createTestApp,
  mockDb,
  resetStore,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'

// What a registry is built from is asked of the database by name (a prepare)
// or whole (the palette), never as one page of the list filtered here: a page
// holds 100, and the 101st installed node was neither generated nor shown.

async function installNode(nodeId: string) {
  await mockDb.installNode({
    id: `inst-${nodeId}`,
    organizationId: TEST_ORG_ID,
    nodeId,
    version: '1.0.0',
    bundle: JSON.stringify({
      definition: {
        id: nodeId,
        name: nodeId,
        version: '1.0.0',
        description: 'A node',
        category: 'Utilities',
        author: 'test',
        license: 'MIT',
        configSchema: {},
        outputSchema: {},
        providers: ['cloudflare'],
      },
      templates: {
        cloudflare: `export default async function () { return { from: ${JSON.stringify(nodeId)} } }`,
      },
    }),
    installedBy: TEST_USER_ID,
  })
}

function url(path: string) {
  return `${path}${path.includes('?') ? '&' : '?'}projectId=${TEST_PROJECT_ID}`
}

const ir = {
  metadata: {
    name: 'test',
    version: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  nodes: [
    {
      id: 'first',
      type: 'step',
      name: 'First',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      data: { code: 'return 1;' },
    },
    {
      id: 'notify',
      type: 'used_node',
      name: 'Notify',
      position: { x: 0, y: 100 },
      version: '1.0.0',
      data: {},
    },
  ],
  edges: [{ id: 'e1', source: 'first', target: 'notify' }],
  entryNodeId: 'first',
}

describe('installed nodes read for a registry', () => {
  let app: ReturnType<typeof createTestApp>

  beforeEach(() => {
    resetStore()
    app = createTestApp()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('a prepare asks for the installed nodes the workflow uses, by name', async () => {
    // A full list page of other nodes sits in front of the one it uses.
    for (let i = 0; i < 100; i++) await installNode(`unused_node_${i}`)
    await installNode('used_node')
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Test',
    })
    const saved = await app.request(url('/api/workflows/wf-1/versions'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ir }),
    })
    expect(saved.status).toBe(201)

    const byName = vi.spyOn(mockDb, 'listInstalledNodeBundles')
    const res = await app.request(url('/api/workflows/wf-1/source'))
    expect(res.status).toBe(200)
    // Its template was found and generated, past the page.
    expect(JSON.stringify(await res.json())).toContain('from: \\"used_node\\"')

    // The types its graph uses that the instance's own registry lacks (the
    // test app has none, so `step` is among them): never one it does not use.
    expect(byName).toHaveBeenCalledTimes(1)
    const [organizationId, nodeIds] = byName.mock.calls[0]!
    expect(organizationId).toBe(TEST_ORG_ID)
    expect(nodeIds).toContain('used_node')
    expect(nodeIds).not.toContain('unused_node_0')
  })

  it('the palette reads every installed node, past a list page', async () => {
    for (let i = 0; i < 105; i++) await installNode(`node_${i}`)

    const res = await app.request(`/api/nodes?organizationId=${TEST_ORG_ID}`)
    expect(res.status).toBe(200)
    const ids = ((await res.json()) as { id: string }[]).map((definition) => definition.id)
    expect(ids.filter((id) => id.startsWith('node_'))).toHaveLength(105)
  })
})
