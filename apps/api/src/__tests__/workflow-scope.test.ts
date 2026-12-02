import { beforeEach, describe, expect, it, vi } from 'vitest'
import { presetPermissions } from '@awaitstep/ir'
import { hashApiKey } from '../lib/api-key-hash.js'
import {
  createTestApp,
  mockDb,
  resetStore,
  TEST_ORG_ID,
  TEST_ORG_SLUG,
  TEST_PROJECT_ID,
  TEST_PROJECT_SLUG,
  TEST_USER_ID,
  TEST_WORKSPACE_ID,
} from './helpers.js'

const KEY = 'ask_workflow-scope-key'
let app: ReturnType<typeof createTestApp>

beforeEach(async () => {
  resetStore()
  vi.restoreAllMocks()
  app = createTestApp()
  await mockDb.createWorkflow({
    id: 'wf-1',
    projectId: TEST_PROJECT_ID,
    createdBy: TEST_USER_ID,
    name: 'Flow',
  })
  await mockDb.createApiKey({
    id: 'key-1',
    level: 'project',
    organizationId: TEST_ORG_ID,
    projectIds: [TEST_PROJECT_ID],
    createdBy: TEST_USER_ID,
    name: 'key',
    keyHash: await hashApiKey(KEY),
    keyPrefix: KEY.slice(0, 8),
    scopes: '["read"]',
    permissions: JSON.stringify(presetPermissions('project', 'full')),
    expiresAt: null,
  })
})

function accessReads() {
  return {
    merged: vi.spyOn(mockDb, 'getWorkflowInProject'),
    project: vi.spyOn(mockDb, 'getProjectIfMember'),
    workflow: vi.spyOn(mockDb, 'getWorkflowForUser'),
  }
}

describe('a workflow item’s access', () => {
  it.each([
    ['its page', `/api/workflows/wf-1/page/place?projectId=${TEST_PROJECT_ID}`],
    [
      'the workflow itself',
      `/api/workflows/wf-1?org=${TEST_ORG_SLUG}&project=${TEST_PROJECT_SLUG}`,
    ],
    ['its runs', `/api/workflows/wf-1/runs?projectId=${TEST_PROJECT_ID}&workspace=default`],
    // Matched by two mounts (`/custom-nodes` and `/custom-nodes/*`).
    ['its own nodes', `/api/workflows/wf-1/custom-nodes?projectId=${TEST_PROJECT_ID}`],
  ])('is one read for a signed-in request to %s', async (_name, path) => {
    // The fake answers the one read from the two it stands for, so it is answered ahead of them.
    const found = await mockDb.getWorkflowInProject(
      TEST_USER_ID,
      'wf-1',
      { id: TEST_PROJECT_ID },
      path.includes('workspace=') ? { slug: 'default' } : undefined,
    )
    const reads = accessReads()
    reads.merged.mockResolvedValue(found)
    const res = await app.request(path)
    expect(res.status).toBe(200)
    expect(reads.merged).toHaveBeenCalledTimes(1)
    expect(reads.project).not.toHaveBeenCalled()
    expect(reads.workflow).not.toHaveBeenCalled()
  })

  it('answers the place from the row the access check read', async () => {
    const res = await app.request(`/api/workflows/wf-1/page/place?projectId=${TEST_PROJECT_ID}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      id: 'wf-1',
      name: 'Flow',
      kind: 'workflow',
      workspaceId: TEST_WORKSPACE_ID,
    })
  })

  it.each([
    ['names no project', '/api/workflows/wf-1', 400],
    ['names another project', '/api/workflows/wf-1?projectId=elsewhere', 404],
    [
      'names a workspace that is not the project’s',
      `/api/workflows/wf-1?projectId=${TEST_PROJECT_ID}&workspace=nope`,
      404,
    ],
    [
      'names a workflow that is not there',
      `/api/workflows/wf-nope?projectId=${TEST_PROJECT_ID}`,
      404,
    ],
  ])('refuses a signed-in request that %s', async (_name, path, status) => {
    const res = await app.request(path)
    expect(res.status).toBe(status)
  })

  it('leaves a key to the project it addresses, then the workflow', async () => {
    const reads = accessReads()
    const res = await app.request(`/api/workflows/wf-1?projectId=${TEST_PROJECT_ID}`, {
      headers: { Authorization: `Bearer ${KEY}` },
    })
    expect(res.status).toBe(200)
    expect(reads.merged).not.toHaveBeenCalled()
    expect(reads.project).toHaveBeenCalledTimes(1)
    expect(reads.workflow).toHaveBeenCalledTimes(1)
  })
})
