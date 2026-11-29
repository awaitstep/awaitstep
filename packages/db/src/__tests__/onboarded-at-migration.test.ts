import { describe, it, expect, afterEach, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/better-sqlite3'
import { migrate as migrateSqlite } from 'drizzle-orm/better-sqlite3/migrator'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { migrate as migratePg } from 'drizzle-orm/pglite/migrator'

// The first-run screens (/welcome) are for new accounts only: every account
// that exists when the column arrives is stamped with its creation time, and
// one created afterwards starts without a stamp. An organization that had
// taken the page's slug is renamed.

const SQLITE_FOLDER = fileURLToPath(new URL('../../drizzle/sqlite', import.meta.url))
const PG_FOLDER = fileURLToPath(new URL('../../drizzle/pg', import.meta.url))
const TAG = 'onboarded_at'

const temps: string[] = []
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function folderBefore(folder: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'awaitstep-migrations-'))
  temps.push(dir)
  cpSync(folder, dir, { recursive: true })
  const journalPath = join(dir, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
  const index = journal.entries.findIndex((entry) => entry.tag.endsWith(`_${TAG}`))
  expect(index, `migration ${TAG} is in the journal`).toBeGreaterThan(0)
  journal.entries = journal.entries.slice(0, index)
  writeFileSync(journalPath, JSON.stringify(journal))
  return dir
}

const CREATED = '2026-10-01T08:30:00.000Z'

describe('onboarded-at migration (sqlite)', () => {
  function migrated(seed: string) {
    const sqlite = new Database(':memory:')
    const db = drizzleSqlite(sqlite)
    migrateSqlite(db, { migrationsFolder: folderBefore(SQLITE_FOLDER) })
    sqlite.exec(seed)
    migrateSqlite(db, { migrationsFolder: SQLITE_FOLDER })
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
    const client = new PGlite()
    const db = drizzlePg(client)
    await migratePg(db, { migrationsFolder: folderBefore(PG_FOLDER) })
    await client.exec(seed)
    await migratePg(db, { migrationsFolder: PG_FOLDER })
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
