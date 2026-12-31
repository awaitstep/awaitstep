import { describe, it, expect, beforeEach } from 'vitest'
import { presetPermissions, type KeyPermissions } from '@awaitstep/ir'
import {
  createTestApp,
  resetStore,
  mockDb,
  TEST_USER_ID,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_WORKSPACE_ID,
} from './helpers.js'
import { hashApiKey } from '../lib/api-key-hash.js'

// What a key reaches, by name (the CLI lays its folders out from it): only
// its own scope, whatever else the organization holds.

const OTHER_PROJECT_ID = 'reach-project-2'

async function seedKey(
  raw: string,
  level: 'project' | 'workspace',
  permissions: KeyPermissions = presetPermissions(level, 'read'),
) {
  const common = {
    id: raw,
    organizationId: TEST_ORG_ID,
    createdBy: TEST_USER_ID,
    name: raw,
    keyHash: await hashApiKey(raw),
    keyPrefix: raw.slice(0, 8),
    scopes: '["read"]',
    permissions: JSON.stringify(permissions),
    expiresAt: null,
  }
  await mockDb.createApiKey(
    level === 'project'
      ? { ...common, level: 'project', projectIds: [TEST_PROJECT_ID] }
      : {
          ...common,
          level: 'workspace',
          projectId: TEST_PROJECT_ID,
          workspaceIds: [TEST_WORKSPACE_ID],
        },
  )
}

const as = (raw: string): RequestInit => ({ headers: { Authorization: `Bearer ${raw}` } })

interface Reach {
  level: string
  places: { kind: string; id: string; slug: string; projectSlug: string | null }[]
}

describe('GET /api/key/reach', () => {
  let app: ReturnType<typeof createTestApp>

  beforeEach(async () => {
    resetStore()
    app = createTestApp()
    await mockDb.createProject({
      id: OTHER_PROJECT_ID,
      organizationId: TEST_ORG_ID,
      name: 'Other Project',
      slug: 'other-project',
      defaultWorkspaceId: `${OTHER_PROJECT_ID}-ws`,
    })
  })

  it('lists a project key’s organization and its one project, not the project beside it', async () => {
    await seedKey('ask_reach-project', 'project')
    const res = await app.request('/api/key/reach', as('ask_reach-project'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as Reach
    expect(body.level).toBe('project')
    expect(body.places.map(({ kind, id }) => `${kind}:${id}`)).toEqual([
      `organization:${TEST_ORG_ID}`,
      `project:${TEST_PROJECT_ID}`,
    ])
  })

  it('gives a workspace key its workspace with the slug of the project it is in', async () => {
    await seedKey('ask_reach-workspace', 'workspace')
    const res = await app.request('/api/key/reach', as('ask_reach-workspace'))
    const body = (await res.json()) as Reach
    const workspace = body.places.find((place) => place.kind === 'workspace')
    expect(workspace).toMatchObject({ id: TEST_WORKSPACE_ID, projectSlug: expect.any(String) })
    expect(body.places.some((place) => place.kind === 'project')).toBe(false)
  })

  it('refuses a key that may read nothing', async () => {
    await seedKey('ask_reach-empty', 'project', {})
    const res = await app.request('/api/key/reach', as('ask_reach-empty'))
    expect(res.status).toBe(403)
  })

  it('tells a signed-in person this read is a key’s', async () => {
    const res = await app.request('/api/key/reach')
    expect(res.status).toBe(400)
  })
})
