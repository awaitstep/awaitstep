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

  it('is one read for a project key too, held to the key’s projects in the statement', async () => {
    const hold = { projectIds: [TEST_PROJECT_ID], slug: undefined }
    const found = await mockDb.getWorkflowInProject(
      TEST_USER_ID,
      'wf-1',
      { id: TEST_PROJECT_ID },
      undefined,
      hold,
    )
    const reads = accessReads()
    reads.merged.mockResolvedValue(found)
    // The key reaches one project, so it need not name it.
    const res = await app.request('/api/workflows/wf-1', {
      headers: { Authorization: `Bearer ${KEY}` },
    })
    expect(res.status).toBe(200)
    expect(reads.merged).toHaveBeenCalledTimes(1)
    expect(reads.merged).toHaveBeenCalledWith(
      TEST_USER_ID,
      'wf-1',
      { id: TEST_PROJECT_ID },
      undefined,
      hold,
    )
    expect(reads.project).not.toHaveBeenCalled()
    expect(reads.workflow).not.toHaveBeenCalled()
  })

  it('is one read for a workspace key, held to the key’s workspaces', async () => {
    const WORKSPACE_KEY = 'ask_workflow-scope-ws-key'
    await mockDb.createApiKey({
      id: 'key-ws',
      level: 'workspace',
      organizationId: TEST_ORG_ID,
      projectId: TEST_PROJECT_ID,
      workspaceIds: [TEST_WORKSPACE_ID],
      createdBy: TEST_USER_ID,
      name: 'workspace key',
      keyHash: await hashApiKey(WORKSPACE_KEY),
      keyPrefix: WORKSPACE_KEY.slice(0, 8),
      scopes: '["read"]',
      permissions: JSON.stringify(presetPermissions('workspace', 'full')),
      expiresAt: null,
    })
    // The fake answers the one read from the two it stands for, so it is answered ahead of them.
    const found = await mockDb.getWorkflowForWorkspaceKey(
      TEST_USER_ID,
      'wf-1',
      [TEST_WORKSPACE_ID],
      { id: TEST_WORKSPACE_ID },
    )
    const reads = {
      ...accessReads(),
      forKey: vi.spyOn(mockDb, 'getWorkflowForWorkspaceKey').mockResolvedValue(found),
      workspace: vi.spyOn(mockDb, 'getWorkspaceIfMember'),
    }
    const ask = (query = '') =>
      app.request(`/api/workflows/wf-1${query}`, {
        headers: { Authorization: `Bearer ${WORKSPACE_KEY}` },
      })
    expect((await ask()).status).toBe(200)
    expect((await ask('?workspace=default')).status).toBe(200)
    expect(reads.forKey).toHaveBeenCalledTimes(2)
    expect(reads.forKey).toHaveBeenLastCalledWith(TEST_USER_ID, 'wf-1', [TEST_WORKSPACE_ID], {
      slug: 'default',
    })
    // A workspace outside the key's set is refused before anything is read.
    expect((await ask('?workspaceId=ws-other')).status).toBe(404)
    expect(reads.forKey).toHaveBeenCalledTimes(2)
    for (const other of [reads.merged, reads.project, reads.workflow, reads.workspace]) {
      expect(other).not.toHaveBeenCalled()
    }
  })

  it('tells a key a workflow’s page is a person’s before reading anything', async () => {
    const reads = accessReads()
    const res = await app.request('/api/workflows/wf-nope/page/place?projectId=p-nope', {
      headers: { Authorization: `Bearer ${KEY}` },
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'This endpoint requires session authentication' })
    for (const read of Object.values(reads)) expect(read).not.toHaveBeenCalled()
  })
})

// The access read holds the workflow's place, never its variables or code:
// those are read by primary key, once, by the handler that answers with them.
describe('a workflow’s variables and build columns', () => {
  const PROJECT = `projectId=${TEST_PROJECT_ID}`

  beforeEach(async () => {
    await mockDb.updateWorkflow('wf-1', {
      triggerCode: 'export default {}',
      envVarList: [{ name: 'TOKEN', value: 'hidden', isSecret: true }],
    })
  })

  it.each([
    ['its page', `/api/workflows/wf-1/page/place?${PROJECT}`],
    ['its summary', `/api/workflows/wf-1/summary?${PROJECT}`],
    ['its runs', `/api/workflows/wf-1/runs?${PROJECT}`],
    ['its versions', `/api/workflows/wf-1/versions?${PROJECT}`],
    ['its deployments', `/api/workflows/wf-1/deployments?${PROJECT}`],
    ['its own nodes', `/api/workflows/wf-1/custom-nodes?${PROJECT}`],
  ])('are not read for %s', async (_name, path) => {
    const columns = vi.spyOn(mockDb, 'getWorkflowBuildColumns')
    const whole = vi.spyOn(mockDb, 'getWorkflowById')
    const res = await app.request(path)
    expect(res.status).toBeLessThan(500)
    expect(columns).not.toHaveBeenCalled()
    expect(whole).not.toHaveBeenCalled()
  })

  it('are read once for the workflow itself, the secret masked', async () => {
    const columns = vi.spyOn(mockDb, 'getWorkflowBuildColumns')
    const res = await app.request(`/api/workflows/wf-1?${PROJECT}`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { triggerCode: string; envVars: string }
    expect(body.triggerCode).toBe('export default {}')
    expect(body.envVars).toContain('TOKEN')
    expect(body.envVars).not.toContain('hidden')
    expect(columns).toHaveBeenCalledTimes(1)
  })

  it('answer not found when the workflow went between the two reads', async () => {
    vi.spyOn(mockDb, 'getWorkflowBuildColumns').mockResolvedValue(null)
    const res = await app.request(`/api/workflows/wf-1?${PROJECT}`)
    expect(res.status).toBe(404)
  })

  it('are read for a change to the variables, and not for a rename', async () => {
    const columns = vi.spyOn(mockDb, 'getWorkflowBuildColumns')
    const patch = (body: unknown) =>
      app.request(`/api/workflows/wf-1?${PROJECT}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    expect((await patch({ name: 'Renamed' })).status).toBe(200)
    expect(columns).not.toHaveBeenCalled()
    expect(
      (await patch({ envVars: [{ name: 'TOKEN', value: 'next', isSecret: true }] })).status,
    ).toBe(200)
    expect(columns).toHaveBeenCalledTimes(1)
  })
})
