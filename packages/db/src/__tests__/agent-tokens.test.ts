import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  type Harness,
  T0,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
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
})
