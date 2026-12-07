import { describe, it, expect, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { pgBefore, sqliteBefore } from './fixtures/migration-db.js'

// /ext is a page (your account's extension pages): an organization that had
// taken the slug is renamed, so its pages stay reachable.

const TAG = 'ext_slug'

const CREATED = '2026-10-01T08:30:00.000Z'

describe('ext slug migration (sqlite)', () => {
  function slugsAfter(seed: string) {
    const { sqlite, migrateRest } = sqliteBefore(TAG)
    sqlite.exec(seed)
    migrateRest()
    return sqlite.prepare('SELECT id, slug FROM organization ORDER BY id').all()
  }
  const org = (id: string, slug: string) =>
    `INSERT INTO organization (id, name, slug, createdAt) VALUES ('${id}', 'W', '${slug}', '${CREATED}');`

  it('renames an organization that took the slug, with a suffix when the plain name is taken', () => {
    expect(slugsAfter(org('Org_1', 'ext') + org('org-2', 'acme'))).toEqual([
      { id: 'Org_1', slug: 'ext-org' },
      { id: 'org-2', slug: 'acme' },
    ])
    expect(slugsAfter(org('Org_1', 'ext') + org('org-2', 'ext-org'))).toEqual([
      { id: 'Org_1', slug: expect.stringMatching(/^ext-[0-9a-f]{8}$/) },
      { id: 'org-2', slug: 'ext-org' },
    ])
  })
})

describe('ext slug migration (pg)', () => {
  async function slugsAfter(seed: string) {
    const { client, migrateRest } = await pgBefore(TAG)
    await client.exec(seed)
    await migrateRest()
    const { rows } = await client.query('SELECT id, slug FROM organization ORDER BY id')
    return rows
  }
  const org = (id: string, slug: string) =>
    `INSERT INTO organization (id, name, slug, created_at) VALUES ('${id}', 'W', '${slug}', '${CREATED}');`

  it('renames an organization that took the slug, with a suffix when the plain name is taken', async () => {
    expect(await slugsAfter(org('Org_1', 'ext') + org('org-2', 'acme'))).toEqual([
      { id: 'Org_1', slug: 'ext-org' },
      { id: 'org-2', slug: 'acme' },
    ])
    expect(await slugsAfter(org('Org_1', 'ext') + org('org-2', 'ext-org'))).toEqual([
      { id: 'Org_1', slug: expect.stringMatching(/^ext-[0-9a-f]{8}$/) },
      { id: 'org-2', slug: 'ext-org' },
    ])
  })
})
