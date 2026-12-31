import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq, inArray } from 'drizzle-orm'
import {
  type Harness,
  T0,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

// Every test opens its own Postgres; under a parallel `pnpm test` that can run
// past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// Agent apps' OAuth tokens, through the real migrations on every driver:
// what the maintenance purge removes and what it keeps.

const CUT = '2026-10-30T12:00:00.000Z'
const BEFORE = '2026-10-30T11:00:00.000Z'
const AFTER = '2026-10-30T13:00:00.000Z'
const CLIENT = 'https://agent.example/client.json'

async function seedTokens(h: Harness, dialect: string) {
  const s = h.schema
  // Postgres keeps a list as an array; SQLite (and D1) as JSON text.
  const list = (items: string[]) => (dialect === 'pg' ? items : JSON.stringify(items))
  await h.db.insert(s.oauthClient).values({
    id: 'c-1',
    clientId: CLIENT,
    redirectUris: list(['http://127.0.0.1:3000/callback']),
    createdAt: T0,
    updatedAt: T0,
  })
  const refresh = (id: string, expiresAt: string, revoked: string | null = null) => ({
    id,
    token: `t-${id}`,
    clientId: CLIENT,
    userId: 'u-ama',
    scopes: list(['openid']),
    expiresAt,
    revoked,
    createdAt: T0,
  })
  await h.db
    .insert(s.oauthRefreshToken)
    .values([
      refresh('r-gone', BEFORE),
      refresh('r-live', AFTER),
      refresh('r-rotated', AFTER, BEFORE),
    ])
  const access = (id: string, expiresAt: string) => ({
    id,
    token: `t-${id}`,
    clientId: CLIENT,
    userId: 'u-ama',
    scopes: list(['openid']),
    expiresAt,
    createdAt: T0,
  })
  await h.db.insert(s.oauthAccessToken).values([access('a-gone', BEFORE), access('a-live', AFTER)])
  await h.db.insert(s.oauthClientAssertion).values([
    { id: 'ca-gone', expiresAt: BEFORE },
    { id: 'ca-live', expiresAt: AFTER },
  ])
}

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('agent tokens on %s', (dialect, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await seedTokens(h, dialect)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  it('purges what ran out, and keeps a revoked refresh token until it runs out', async () => {
    expect(await h.adapter.purgeExpiredOAuthTokens(CUT)).toBe(3)
    const ids = async (table: string) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ((await h.db.select({ id: h.schema[table].id }).from(h.schema[table])) as any[])
        .map((r: { id: string }) => r.id)
        .sort()
    expect(await ids('oauthRefreshToken')).toEqual(['r-live', 'r-rotated'])
    expect(await ids('oauthAccessToken')).toEqual(['a-live'])
    expect(await ids('oauthClientAssertion')).toEqual(['ca-live'])
  })

  it('purges apps registered before the cut that no one approved, and keeps the rest', async () => {
    const s = h.schema
    const list = (items: string[]) => (dialect === 'pg' ? items : JSON.stringify(items))
    const app = (id: string, createdAt: string) => ({
      id,
      clientId: `https://${id}.example/client.json`,
      redirectUris: list(['http://127.0.0.1:3000/callback']),
      createdAt,
      updatedAt: createdAt,
    })
    await h.db
      .insert(s.oauthClient)
      .values([app('c-unused', BEFORE), app('c-approved', BEFORE), app('c-new', AFTER)])
    await h.db.insert(s.oauthConsent).values({
      id: 'consent-1',
      clientId: 'https://c-approved.example/client.json',
      userId: 'u-ama',
      scopes: list(['openid']),
      createdAt: BEFORE,
      updatedAt: BEFORE,
    })
    expect(await h.adapter.purgeUnusedOAuthClients(CUT)).toBe(1)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ids = ((await h.db.select({ id: s.oauthClient.id }).from(s.oauthClient)) as any[])
      .map((r: { id: string }) => r.id)
      .sort()
    expect(ids).toEqual(['c-1', 'c-approved', 'c-new'])
  })

  it('gives tokens only for a live grant whose maker is still in its organization', async () => {
    const grant = (id: string, organizationId: string) =>
      h.adapter.createApiKey({
        id,
        level: 'organization',
        organizationId,
        createdBy: 'u-ama',
        name: 'Agent (agent app)',
        keyHash: `hash-${id}`,
        keyPrefix: 'ask_xxxx',
        scopes: '[]',
        permissions: '{}',
        expiresAt: null,
        oauth: { clientId: CLIENT, sessionId: 'sess-1' },
      })
    await grant('g-acme', 'org-acme')
    await grant('g-globex', 'org-globex')
    expect(await h.adapter.claimLiveOAuthGrant('g-acme', 'u-ama')).toBe(true)
    expect(await h.adapter.claimLiveOAuthGrant('g-acme', 'u-ben')).toBe(false)
    await h.db.delete(h.schema.member).where(eq(h.schema.member.id, 'm-3'))
    expect(await h.adapter.claimLiveOAuthGrant('g-globex', 'u-ama')).toBe(false)
    await h.adapter.revokeApiKey('g-acme', { level: 'organization', organizationId: 'org-acme' })
    expect(await h.adapter.claimLiveOAuthGrant('g-acme', 'u-ama')).toBe(false)
  })
  it('names the places a key reaches, only those in its organization', async () => {
    const places = await h.adapter.keyPlaces(
      'org-acme',
      ['p-101', 'p-g', 'p-missing'],
      ['ws-sales', 'ws-202', 'ws-missing'],
    )
    const byId = places
      .map(({ kind, id, name, slug, projectId }) => ({ kind, id, name, slug, projectId }))
      .sort((a, b) => a.id.localeCompare(b.id))
    expect(byId).toEqual([
      {
        kind: 'project',
        id: 'p-101',
        name: 'Project 101',
        slug: 'project-101',
        projectId: 'p-101',
      },
      {
        kind: 'workspace',
        id: 'ws-202',
        name: expect.any(String),
        slug: expect.any(String),
        projectId: 'p-202',
      },
      { kind: 'workspace', id: 'ws-sales', name: 'Sales', slug: 'sales', projectId: 'p-101' },
    ])
    expect(await h.adapter.keyPlaces('org-globex', ['p-101'], ['ws-sales'])).toEqual([])
    expect(await h.adapter.keyPlaces('org-acme', [], [])).toEqual([])
  })

  it('lists a key’s reach with the slugs a path is made of, never another organization’s', async () => {
    const reach = await h.adapter.keyReach(
      'org-acme',
      ['p-101', 'p-g', 'p-missing'],
      ['ws-sales', 'ws-202', 'ws-missing'],
    )
    expect(reach.map(({ kind, id }) => `${kind}:${id}`).sort()).toEqual([
      'organization:org-acme',
      'project:p-101',
      'workspace:ws-202',
      'workspace:ws-sales',
    ])
    expect(reach.find((row) => row.id === 'ws-sales')).toMatchObject({
      slug: 'sales',
      projectId: 'p-101',
      projectSlug: 'project-101',
    })
    expect(reach.find((row) => row.kind === 'organization')).toMatchObject({
      projectId: null,
      projectSlug: null,
    })
    const other = await h.adapter.keyReach('org-globex', ['p-101'], ['ws-sales'])
    expect(other.map(({ kind }) => kind)).toEqual(['organization'])
  })

  describe('connected apps', () => {
    const NOW = '2026-11-10T00:00:00.000Z'
    const MONTH = 30 * 24 * 3_600_000
    const grant = (
      id: string,
      over: Partial<{
        createdBy: string
        organizationId: string
        level: 'organization' | 'project' | 'workspace'
        source: 'key' | 'oauth'
        expiresAt: string | null
        revokedAt: string | null
        oauthClientId: string | null
        createdAt: string
      }> = {},
    ) => ({
      id,
      organizationId: 'org-acme',
      level: 'workspace' as const,
      createdBy: 'u-ama',
      name: `${id} (agent app)`,
      keyHash: `h-${id}`,
      keyPrefix: 'ask_',
      scopes: '[]',
      permissions: '{"workflows":["read"]}',
      expiresAt: '2026-12-01T00:00:00.000Z',
      createdAt: T0,
      source: 'oauth' as const,
      oauthClientId: CLIENT,
      ...over,
    })

    beforeEach(async () => {
      const s = h.schema
      await h.db
        .update(s.oauthClient)
        .set({ name: 'Claude Code' })
        .where(eq(s.oauthClient.id, 'c-1'))
      await h.db
        .insert(s.apiKeys)
        .values([
          grant('g-ws', { createdAt: '2026-11-01T00:00:00.000Z' }),
          grant('g-proj', { level: 'project', oauthClientId: null }),
          grant('g-expired', { expiresAt: '2026-11-01T00:00:00.000Z' }),
          grant('g-long-gone', { expiresAt: '2026-09-01T00:00:00.000Z' }),
          grant('g-revoked', { revokedAt: T0 }),
          grant('g-ben', { createdBy: 'u-ben' }),
        ])
      // A second insert: D1 binds at most 100 values a statement.
      await h.db.insert(s.apiKeys).values([
        // Ben isn't in Globex (any more): his app there stopped with him.
        grant('g-left', { createdBy: 'u-ben', organizationId: 'org-globex' }),
        grant('k-key', { source: 'key', oauthClientId: null }),
      ])
      await h.db.insert(s.apiKeyWorkspaces).values([
        { keyId: 'g-ws', workspaceId: 'ws-sales' },
        { keyId: 'g-ws', workspaceId: 'ws-202', revokedAt: T0 },
        { keyId: 'g-expired', workspaceId: 'ws-sales' },
        { keyId: 'g-ben', workspaceId: 'ws-sales' },
      ])
      await h.db.insert(s.apiKeyProjects).values([{ keyId: 'g-proj', projectId: 'p-101' }])
    })

    it('lists only the person’s own agent apps, live and lately expired, with their live places', async () => {
      const apps = await h.adapter.listConnectedApps('u-ama', NOW, MONTH)
      expect(apps.map((a) => a.id)).toEqual(['g-ws', 'g-proj', 'g-expired'])
      expect(apps[0]).toMatchObject({
        appName: 'Claude Code',
        level: 'workspace',
        organizationName: 'Acme',
        places: [{ kind: 'workspace', name: 'Sales', projectName: 'Project 101' }],
        redirectUris: ['http://127.0.0.1:3000/callback'],
      })
      // An app with no client row reads as the grant's own name.
      expect(apps[1]).toMatchObject({
        appName: 'g-proj (agent app)',
        places: [{ kind: 'project', name: 'Project 101', projectName: null }],
        redirectUris: [],
      })
      expect(await h.adapter.listConnectedApps('u-cleo', NOW, MONTH)).toEqual([])
    })

    it('names no place the person can no longer open, and lists it last', async () => {
      // Ama is a plain member of Globex with no role in its project.
      await h.db
        .insert(h.schema.apiKeys)
        .values(grant('g-globex', { level: 'project', organizationId: 'org-globex' }))
      await h.db.insert(h.schema.apiKeyProjects).values([
        { keyId: 'g-globex', projectId: 'p-g' },
        { keyId: 'g-globex', projectId: 'p-101' },
      ])
      const apps = await h.adapter.listConnectedApps('u-ama', NOW, MONTH)
      expect(apps.find((a) => a.id === 'g-globex')?.places).toEqual([
        { kind: 'project', name: 'Project 101', projectName: null },
        { kind: 'project', name: null, projectName: null },
      ])
    })

    it('disconnects only the apps the person’s page lists, one or all, naming where each lived', async () => {
      const revoke = (userId: string, id: string | null) =>
        h.adapter.revokeConnectedApps(userId, id, NOW, MONTH)
      expect(await revoke('u-ama', 'g-ben')).toEqual([])
      expect(await revoke('u-ama', 'k-key')).toEqual([])
      expect(await revoke('u-ama', 'g-long-gone')).toEqual([])
      expect(await revoke('u-ama', 'g-expired')).toEqual([
        {
          id: 'g-expired',
          organizationId: 'org-acme',
          projectId: 'p-101',
          workspaceId: 'ws-sales',
          name: 'g-expired (agent app)',
          keyHash: 'h-g-expired',
        },
      ])
      const rest = await revoke('u-ama', null)
      expect(rest.map((r) => r.id).sort()).toEqual(['g-proj', 'g-ws'])
      expect(rest.find((r) => r.id === 'g-proj')).toMatchObject({
        projectId: 'p-101',
        workspaceId: null,
      })
      expect(await h.adapter.listConnectedApps('u-ama', NOW, MONTH)).toEqual([])
      expect((await h.adapter.listConnectedApps('u-ben', NOW, MONTH)).map((a) => a.id)).toEqual([
        'g-ben',
      ])
      expect((await revoke('u-ben', null)).map((r) => r.id)).toEqual(['g-ben'])
      const left = await h.db
        .select({ id: h.schema.apiKeys.id, revokedAt: h.schema.apiKeys.revokedAt })
        .from(h.schema.apiKeys)
        .where(inArray(h.schema.apiKeys.id, ['k-key', 'g-left', 'g-long-gone']))
      expect(left.every((row) => row.revokedAt === null)).toBe(true)
    })

    it('marks agent apps in the keys tables and names who connected them on revoke', async () => {
      const page = await h.adapter.listKeyRows(
        { list: 'workspace', workspaceId: 'ws-sales' },
        { now: NOW, viewerId: 'u-ben', everyPlace: true, withSuffix: false },
      )
      const source = Object.fromEntries(page.data.map((r) => [r.id, r.source]))
      expect(source['g-ben']).toBe('oauth')
      const revoked = await h.adapter.revokeApiKey('g-ben', {
        level: 'workspace',
        workspaceId: 'ws-sales',
      })
      expect(revoked).toMatchObject({ createdBy: 'u-ben', source: 'oauth' })
    })
  })
})
