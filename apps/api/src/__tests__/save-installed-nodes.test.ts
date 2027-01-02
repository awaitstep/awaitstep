import { beforeEach, describe, expect, it } from 'vitest'
import {
  createTestApp,
  mockDb,
  resetStore,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'

const step = {
  id: 'step-1',
  type: 'step',
  name: 'Hello',
  position: { x: 0, y: 0 },
  version: '1.0.0',
  provider: 'cloudflare',
  data: { code: 'return 1;' },
}
const marketplace = (id: string, type: string) => ({
  id,
  type,
  name: `Send ${id}`,
  position: { x: 200, y: 0 },
  version: '1.0.0',
  provider: 'cloudflare',
  data: {},
})
const irWith = (...nodes: { id: string }[]) => ({
  metadata: {
    name: 'test',
    version: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  nodes: [step, ...nodes],
  // A chain from the start, so every node would run.
  edges: nodes.map((node, index) => ({
    id: `e-${node.id}`,
    source: index === 0 ? 'step-1' : nodes[index - 1]!.id,
    target: node.id,
  })),
  entryNodeId: 'step-1',
})

async function install(organizationId: string, nodeId: string) {
  await mockDb.installNode({
    id: `inst-${organizationId}-${nodeId}`,
    organizationId,
    nodeId,
    version: '1.0.0',
    bundle: JSON.stringify({
      definition: { id: nodeId, name: nodeId, version: '1.0.0', category: 'Utilities' },
      templates: { cloudflare: 'export default async function () {}' },
    }),
    installedBy: TEST_USER_ID,
  })
}

describe('a save that asks for installed nodes only', () => {
  let app: ReturnType<typeof createTestApp>
  const save = (body: unknown) =>
    app.request(`/api/workflows/wf-1/versions?projectId=${TEST_PROJECT_ID}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

  beforeEach(async () => {
    resetStore()
    app = createTestApp()
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Test',
    })
  })

  it('stores nothing and names each node the organization lacks', async () => {
    await install(TEST_ORG_ID, 'own_node')
    // Another organization having it does not count.
    await install('other-org', 'far_node')
    const res = await save({
      ir: irWith(marketplace('a', 'own_node'), marketplace('b', 'far_node')),
      requireInstalledNodes: true,
    })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({
      error: 'Install these nodes in the organization first',
      details: [
        {
          source: 'node',
          nodeId: 'b',
          message: 'Node “Send b” uses “far_node”, which isn’t installed in this organization',
        },
      ],
    })
    expect(await mockDb.getLatestVersion('wf-1')).toBeNull()
  })

  it('saves when every node is built in or installed', async () => {
    await install(TEST_ORG_ID, 'own_node')
    const res = await save({
      ir: irWith(marketplace('a', 'own_node')),
      requireInstalledNodes: true,
    })
    expect(res.status).toBe(201)
  })

  it('stores the document as before when the save does not ask', async () => {
    const res = await save({ ir: irWith(marketplace('b', 'far_node')) })
    expect(res.status).toBe(201)
  })
})
