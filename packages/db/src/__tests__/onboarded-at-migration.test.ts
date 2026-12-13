import { describe, it, expect, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { pgBefore, sqliteBefore } from './fixtures/migration-db.js'

// The first-run screens (/welcome) are for new accounts only: every account
// that exists when the column arrives is stamped with its creation time, and
// one created afterwards starts without a stamp. An organization that had
// taken the page's slug is renamed.

const TAG = 'onboarded_at'

const CREATED = '2026-10-01T08:30:00.000Z'

describe('onboarded-at migration (sqlite)', () => {
  function migrated(seed: string) {
    const { sqlite, migrateRest } = sqliteBefore(TAG)
    sqlite.exec(seed)
    migrateRest()
    return sqlite
  }
  const person = (id: string) =>
    `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('${id}', 'A', '${id}@example.test', 1, '${CREATED}', '${CREATED}');`

  it('stamps existing accounts with their creation time, and not later ones', () => {
    const sqlite = migrated(person('u-old'))
    sqlite.exec(person('u-new'))

    const rows = sqlite.prepare('SELECT id, onboardedAt FROM user ORDER BY id').all()
    expect(rows).toEqual([
      { id: 'u-new', onboardedAt: null },
      { id: 'u-old', onboardedAt: CREATED },
    ])
  })

  it('renames an organization that took the page’s slug, with a suffix when the plain name is taken', () => {
    const org = (id: string, slug: string) =>
      `INSERT INTO organization (id, name, slug, createdAt) VALUES ('${id}', 'W', '${slug}', '${CREATED}');`
    const slugs = (sqlite: Database.Database) =>
      sqlite.prepare('SELECT id, slug FROM organization ORDER BY id').all()

    expect(slugs(migrated(org('Org_1', 'welcome') + org('org-2', 'acme')))).toEqual([
      { id: 'Org_1', slug: 'welcome-org' },
      { id: 'org-2', slug: 'acme' },
    ])
    expect(slugs(migrated(org('Org_1', 'welcome') + org('org-2', 'welcome-org')))).toEqual([
      { id: 'Org_1', slug: expect.stringMatching(/^welcome-[0-9a-f]{8}$/) },
      { id: 'org-2', slug: 'welcome-org' },
    ])
  })
})

describe('onboarded-at migration (pg)', () => {
  async function migrated(seed: string) {
    const { client, migrateRest } = await pgBefore(TAG)
    await client.exec(seed)
    await migrateRest()
    return client
  }
  const person = (id: string) =>
    `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES ('${id}', 'A', '${id}@example.test', true, '${CREATED}', '${CREATED}');`

  it('stamps existing accounts with their creation time, and not later ones', async () => {
    const client = await migrated(person('u-old'))
    await client.exec(person('u-new'))

    const { rows } = await client.query<{ id: string; same: boolean | null }>(
      'SELECT id, onboarded_at = created_at AS same FROM "user" ORDER BY id',
    )
    expect(rows).toEqual([
      { id: 'u-new', same: null },
      { id: 'u-old', same: true },
    ])
  })

  it('renames an organization that took the page’s slug, with a suffix when the plain name is taken', async () => {
    const org = (id: string, slug: string) =>
      `INSERT INTO organization (id, name, slug) VALUES ('${id}', 'W', '${slug}');`
    const slugs = async (client: PGlite) =>
      (await client.query('SELECT id, slug FROM organization ORDER BY id')).rows

    expect(await slugs(await migrated(org('Org_1', 'welcome') + org('org-2', 'acme')))).toEqual([
      { id: 'Org_1', slug: 'welcome-org' },
      { id: 'org-2', slug: 'acme' },
    ])
    expect(
      await slugs(await migrated(org('Org_1', 'welcome') + org('org-2', 'welcome-org'))),
    ).toEqual([
      { id: 'Org_1', slug: expect.stringMatching(/^welcome-[0-9a-f]{8}$/) },
      { id: 'org-2', slug: 'welcome-org' },
    ])
  })
})
