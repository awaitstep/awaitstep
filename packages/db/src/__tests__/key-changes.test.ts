import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { ApiKeyTarget, KeyReplacement } from '../types.js'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const ORG: ApiKeyTarget = { level: 'organization', organizationId: 'org-acme' }
const PROJECT: ApiKeyTarget = { level: 'project', projectId: 'p-101' }
const SOON = '2026-11-02T12:00:00.000Z'
const LATER = '2027-01-31T12:00:00.000Z'
const READ = '{"workflows":["read"]}'
const RUN = '{"workflows":["read","run"]}'

const CHECK = {
  idPrefix: 'ntf_exp',
  event: 'api_key.expiring',
  kind: 'expiry' as const,
  needsAction: true,
  now: '2026-10-30T12:00:00.000Z',
  warnBefore: '2026-11-06T12:00:00.000Z',
  lastWarnBefore: '2026-10-31T12:00:00.000Z',
}

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
] as const)('changing a key on %s', (_name, makeHarness) => {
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
    extra: { expiresAt?: string | null; parentKeyId?: string; createdBy?: string } = {},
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
      permissions: READ,
      ...at,
      ...extra,
    })

  const next = (over: Partial<KeyReplacement> = {}): KeyReplacement => ({
    keyHash: 'hash-new',
    keyPrefix: 'ask_wxyz',
    keySuffix: '9b2c',
    expiresAt: null,
    createdBy: 'u-ben',
    ...over,
  })

  const edit = { permissions: RUN, scopes: '["read","write"]', expiresAt: LATER }

  it('edits a key’s grid and expiry, its secret still working', async () => {
    await mint('k', { level: 'project', projectIds: ['p-101'] }, { expiresAt: SOON })
    const held = (await h.adapter.getHeldApiKey('k', PROJECT))!
    expect(held).toMatchObject({ expiresAt: SOON, permissions: READ, opens: true })
    expect(await h.adapter.editApiKey(held, PROJECT, edit)).toBe(true)
    expect(await h.adapter.getApiKeyAuthByHash('hash-k')).toMatchObject({
      permissions: RUN,
      expiresAt: LATER,
      createdBy: 'u-ama',
    })
  })

  it('ends the old secret and gives the key to whoever regenerated it', async () => {
    await mint('k', { level: 'project', projectIds: ['p-101'] }, { expiresAt: SOON })
    await h.adapter.updateApiKeyLastUsed('k', SOON, SOON)
    const held = (await h.adapter.getHeldApiKey('k', PROJECT, 'u-ben'))!
    expect(await h.adapter.replaceApiKeySecret(held, PROJECT, next({ expiresAt: LATER }))).toBe(
      true,
    )
    expect(await h.adapter.getApiKeyAuthByHash('hash-k')).toBeNull()
    expect(await h.adapter.getApiKeyAuthByHash('hash-new')).toMatchObject({
      id: 'k',
      permissions: READ,
      expiresAt: LATER,
      lastUsedAt: null,
      createdBy: 'u-ben',
      projectScopes: ['p-101'],
    })
  })

  it('writes one of two changes made from the same read', async () => {
    await mint('k', { level: 'organization' })
    const held = (await h.adapter.getHeldApiKey('k', ORG))!
    const both = await Promise.all([
      h.adapter.replaceApiKeySecret(held, ORG, next({ keyHash: 'hash-1' })),
      h.adapter.replaceApiKeySecret(held, ORG, next({ keyHash: 'hash-2' })),
    ])
    expect([...both].sort()).toEqual([false, true])
    const winner = both[0] ? 'hash-1' : 'hash-2'
    expect(await h.adapter.getApiKeyAuthByHash(winner)).not.toBeNull()
    expect(await h.adapter.editApiKey(held, ORG, edit)).toBe(false)
  })

  it('is refused once the key is revoked, whatever was read before', async () => {
    await mint('k', { level: 'organization' })
    const held = (await h.adapter.getHeldApiKey('k', ORG))!
    await h.adapter.revokeApiKey('k', ORG)
    expect(await h.adapter.editApiKey(held, ORG, edit)).toBe(false)
    expect(await h.adapter.replaceApiKeySecret(held, ORG, next())).toBe(false)
    expect(await h.adapter.getHeldApiKey('k', ORG)).toBeNull()
  })

  it('finds a key only at its home, and never an agent app', async () => {
    await mint('k-many', { level: 'project', projectIds: ['p-101', 'p-202'] })
    await mint('k-ws', { level: 'workspace', projectId: 'p-101', workspaceIds: ['ws-sales'] })
    await mint('k-app', { level: 'organization' })
    await h.db
      .update(h.schema.apiKeys)
      .set({ source: 'oauth' })
      .where(eq(h.schema.apiKeys.id, 'k-app'))
    const found = async (id: string, target: ApiKeyTarget) =>
      (await h.adapter.getHeldApiKey(id, target)) !== null
    expect(await found('k-many', ORG)).toBe(true)
    expect(await found('k-many', PROJECT)).toBe(false)
    expect(await found('k-many', { level: 'organization', organizationId: 'org-globex' })).toBe(
      false,
    )
    expect(await found('k-ws', { level: 'workspace', workspaceId: 'ws-sales' })).toBe(true)
    expect(await found('k-ws', { level: 'workspace', workspaceId: 'ws-ops' })).toBe(false)
    expect(await found('k-ws', PROJECT)).toBe(false)
    expect(await found('k-app', ORG)).toBe(false)
  })

  it('keeps a revoked place out of a regenerated key', async () => {
    await mint('k', { level: 'project', projectIds: ['p-101', 'p-202'] })
    await h.adapter.revokeApiKeyScope({ level: 'project', keyId: 'k', projectId: 'p-202' })
    const held = (await h.adapter.getHeldApiKey('k', ORG, 'u-ben'))!
    expect(await h.adapter.replaceApiKeySecret(held, ORG, next())).toBe(true)
    expect((await h.adapter.getApiKeyAuthByHash('hash-new'))?.projectScopes).toEqual(['p-101'])
  })

  it.each([
    ['a project key', { level: 'project', projectIds: ['p-101'] } as const, PROJECT],
    [
      'a workspace key',
      { level: 'workspace', projectId: 'p-101', workspaceIds: ['ws-sales', 'ws-ops'] } as const,
      PROJECT,
    ],
    ['an organization key', { level: 'organization' } as const, ORG],
  ])('never gives %s to someone who can’t open its places', async (_what, at, target) => {
    await mint('k', at)
    const held = (await h.adapter.getHeldApiKey('k', target, 'u-cleo'))!
    expect(held.opens).toBe(false)
    expect(await h.adapter.replaceApiKeySecret(held, target, next({ createdBy: 'u-cleo' }))).toBe(
      false,
    )
    expect(await h.adapter.getApiKeyAuthByHash('hash-k')).not.toBeNull()
  })

  it('changes nothing once a place the key reaches moved to another organization', async () => {
    await mint('k', { level: 'project', projectIds: ['p-101', 'p-202'] })
    const before = (await h.adapter.getHeldApiKey('k', ORG))!
    expect(before.strayed).toBe(false)
    const { projects } = h.schema
    await h.db
      .update(projects)
      .set({ organizationId: 'org-globex' })
      .where(eq(projects.id, 'p-202'))
    const held = (await h.adapter.getHeldApiKey('k', ORG))!
    expect(held.strayed).toBe(true)
    expect(await h.adapter.editApiKey(before, ORG, edit)).toBe(false)
    expect(await h.adapter.replaceApiKeySecret(held, ORG, next({ createdBy: 'u-ama' }))).toBe(false)
    // Off that project, it is an ordinary key again.
    await h.adapter.revokeApiKeyScope({ level: 'project', keyId: 'k', projectId: 'p-202' })
    expect(await h.adapter.editApiKey(before, ORG, edit)).toBe(true)
  })

  it('changes a key whose stored expiry is finer than a millisecond', async () => {
    await mint('k', { level: 'organization' }, { expiresAt: '2026-11-02T12:00:00.123456Z' })
    const held = (await h.adapter.getHeldApiKey('k', ORG))!
    expect(await h.adapter.editApiKey(held, ORG, edit)).toBe(true)
  })

  it('ends the keys the old secret once minted', async () => {
    await mint('k', { level: 'organization' })
    await mint('k-child', { level: 'organization' }, { parentKeyId: 'k' })
    const held = (await h.adapter.getHeldApiKey('k', ORG))!
    await h.adapter.replaceApiKeySecret(held, ORG, next())
    expect(await h.adapter.getApiKeyAuthByHash('hash-k-child')).toBeNull()
  })

  it('warns again about a key whose expiry moved, whoever holds it now', async () => {
    await mint('k', { level: 'organization' }, { expiresAt: SOON })
    await mint('k-still', { level: 'organization' }, { expiresAt: SOON })
    expect(await h.adapter.notifyExpiringKeys(CHECK)).toBe(2)

    const same = (await h.adapter.getHeldApiKey('k-still', ORG))!
    await h.adapter.editApiKey(same, ORG, { ...edit, expiresAt: SOON })
    const held = (await h.adapter.getHeldApiKey('k', ORG))!
    await h.adapter.replaceApiKeySecret(held, ORG, next({ expiresAt: '2026-11-04T12:00:00.000Z' }))
    expect(await h.adapter.notifyExpiringKeys(CHECK)).toBe(1)

    const again = (await h.adapter.getHeldApiKey('k', ORG))!
    await h.adapter.editApiKey(again, ORG, { ...edit, expiresAt: '2026-11-05T12:00:00.000Z' })
    expect(await h.adapter.notifyExpiringKeys(CHECK)).toBe(1)
  })
})
