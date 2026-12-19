import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// A key's hash is read back only by a revoke, which hands it to whatever
// caches keys. Lists and request-time auth never carry it, and dropping one
// place's slice of a key can only ever touch a key that had a slice there.

const RECORD = [
  'createdAt',
  'expiresAt',
  'id',
  'keyPrefix',
  'keySuffix',
  'lastUsedAt',
  'level',
  'name',
  'permissions',
  'revokedAt',
]
// A revoke also answers the hash (to drop it from the cache), and who made the
// key and how (to tell that person when their agent app is cut off).
const REVOKED = [...RECORD, 'keyHash', 'createdBy', 'source'].sort()

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
] as const)('key reads and revokes on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const mint = (
    id: string,
    at:
      | { level: 'organization' }
      | { level: 'project'; projectIds: string[] }
      | { level: 'workspace'; projectId: string; workspaceIds: string[] },
  ) =>
    h.adapter.createApiKey({
      id,
      organizationId: 'org-acme',
      createdBy: 'u-ama',
      name: id,
      keyHash: `hash-${id}`,
      keyPrefix: 'ask_abcd',
      keySuffix: 'a71d',
      scopes: '["read"]',
      permissions: '{"workflows":["read"]}',
      ...at,
    })

  const alive = (id: string) => h.count('api_keys', `id = '${id}' AND revoked_at IS NULL`)

  it('lists keys without their hash, organization, parent or creator', async () => {
    await mint('k-org', { level: 'organization' })
    await mint('k-proj', { level: 'project', projectIds: ['p-101'] })
    await mint('k-ws', { level: 'workspace', projectId: 'p-101', workspaceIds: ['ws-sales'] })

    const listed = [
      ...(await h.adapter.listApiKeysByOrganization('org-acme')).data,
      ...(await h.adapter.listApiKeysByProject('org-acme', 'p-101')).own,
      ...(await h.adapter.listApiKeysByWorkspace('ws-sales', new Date().toISOString())).own,
    ]
    expect(listed.map((k) => k.id).sort()).toEqual(['k-org', 'k-proj', 'k-ws'])
    for (const key of listed) {
      expect(Object.keys(key).sort()).toEqual(
        [...RECORD, 'createdByName', 'projects', 'workspaces'].sort(),
      )
    }
  })

  it('reads a request’s key without its hash, and still judges it by level, grid, expiry and creator', async () => {
    await mint('k-proj', { level: 'project', projectIds: ['p-101', 'p-202'] })
    const auth = await h.adapter.getApiKeyAuthByHash('hash-k-proj')
    expect(auth).toMatchObject({
      id: 'k-proj',
      name: 'k-proj',
      level: 'project',
      keyPrefix: 'ask_abcd',
      keySuffix: 'a71d',
      permissions: '{"workflows":["read"]}',
      expiresAt: null,
      organizationId: 'org-acme',
      createdBy: 'u-ama',
      parentKeyId: null,
      createdByIsMember: true,
      createdByRole: 'owner',
      parentKeyLive: true,
    })
    expect(auth?.projectScopes.sort()).toEqual(['p-101', 'p-202'])
    expect(Object.keys(auth ?? {})).not.toContain('keyHash')
    expect(Object.keys(auth ?? {})).not.toContain('scopes')
  })

  it('notes a key’s use once a window, however many requests arrive in it', async () => {
    await mint('k-org', { level: 'organization' })
    const used = async () => (await h.adapter.getApiKeyAuthByHash('hash-k-org'))!.lastUsedAt
    expect(await used()).toBeNull()
    const window = '2026-12-09T10:00:00.000Z'
    await h.adapter.updateApiKeyLastUsed('k-org', '2026-12-09T10:05:00.000Z', window)
    expect(await used()).toBe('2026-12-09T10:05:00.000Z')
    // Noted inside the window: a second request writes nothing.
    await h.adapter.updateApiKeyLastUsed('k-org', '2026-12-09T10:06:00.000Z', window)
    expect(await used()).toBe('2026-12-09T10:05:00.000Z')
    // The window has moved past it.
    await h.adapter.updateApiKeyLastUsed(
      'k-org',
      '2026-12-09T10:11:00.000Z',
      '2026-12-09T10:06:00.000Z',
    )
    expect(await used()).toBe('2026-12-09T10:11:00.000Z')
  })

  it('answers a revoke with the key’s record, its hash, maker and source, nothing else', async () => {
    await mint('k-org', { level: 'organization' })
    await mint('k-two', { level: 'project', projectIds: ['p-101', 'p-202'] })

    const killed = await h.adapter.revokeApiKey('k-org', {
      level: 'organization',
      organizationId: 'org-acme',
    })
    expect(Object.keys(killed ?? {}).sort()).toEqual(REVOKED)
    expect(killed).toMatchObject({ id: 'k-org', keyHash: 'hash-k-org' })
    expect(killed?.revokedAt).not.toBeNull()

    // One slice of two: the key lives on, and the answer says so.
    const sliced = await h.adapter.revokeApiKeyScope({
      level: 'project',
      keyId: 'k-two',
      projectId: 'p-101',
    })
    expect(Object.keys(sliced ?? {}).sort()).toEqual(REVOKED)
    expect(sliced).toMatchObject({ id: 'k-two', keyHash: 'hash-k-two', revokedAt: null })
    expect(await alive('k-two')).toBe(1)

    // Its last slice: the same unit stamps the key dead and answers it dead.
    const last = await h.adapter.revokeApiKeyScope({
      level: 'project',
      keyId: 'k-two',
      projectId: 'p-202',
    })
    expect(last?.revokedAt).not.toBeNull()
    expect(await alive('k-two')).toBe(0)
  })

  it('leaves a key alive when the place asked to drop its slice never had one', async () => {
    await mint('k-org', { level: 'organization' })
    await mint('k-ws', { level: 'workspace', projectId: 'p-101', workspaceIds: ['ws-sales'] })
    await mint('k-proj', { level: 'project', projectIds: ['p-101'] })

    // No project slice on an organization key or a workspace key; none for p-202 on k-proj;
    // no workspace slice on a project key.
    const refused = [
      await h.adapter.revokeApiKeyScope({ level: 'project', keyId: 'k-org', projectId: 'p-101' }),
      await h.adapter.revokeApiKeyScope({ level: 'project', keyId: 'k-ws', projectId: 'p-101' }),
      await h.adapter.revokeApiKeyScope({ level: 'project', keyId: 'k-proj', projectId: 'p-202' }),
      await h.adapter.revokeApiKeyScope({
        level: 'workspace',
        keyId: 'k-proj',
        workspaceId: 'ws-sales',
      }),
      await h.adapter.revokeApiKeyScope({
        level: 'workspace',
        keyId: 'k-org',
        workspaceId: 'ws-g',
      }),
    ]
    expect(refused).toEqual([null, null, null, null, null])
    expect(await alive('k-org')).toBe(1)
    expect(await alive('k-ws')).toBe(1)
    expect(await alive('k-proj')).toBe(1)
  })
})
