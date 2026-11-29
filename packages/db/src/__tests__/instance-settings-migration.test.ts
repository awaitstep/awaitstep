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

// Instance settings arrive with one row at its open defaults and nobody
// marked owner: an upgraded install keeps working as before, and its oldest
// account claims it later. An organization that had taken the page's slug
// (/instance) is renamed.

const SQLITE_FOLDER = fileURLToPath(new URL('../../drizzle/sqlite', import.meta.url))
const PG_FOLDER = fileURLToPath(new URL('../../drizzle/pg', import.meta.url))
const TAG = 'instance_settings'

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

describe('instance-settings migration (sqlite)', () => {
  function migrated(seed: string) {
    const sqlite = new Database(':memory:')
    const db = drizzleSqlite(sqlite)
    migrateSqlite(db, { migrationsFolder: folderBefore(SQLITE_FOLDER) })
    sqlite.exec(seed)
    migrateSqlite(db, { migrationsFolder: SQLITE_FOLDER })
    return sqlite
  }
  const org = (id: string, slug: string) =>
    `INSERT INTO organization (id, name, slug, createdAt) VALUES ('${id}', 'W', '${slug}', '${CREATED}');`

  it('seeds the one settings row open and marks no existing account owner', () => {
    const sqlite = migrated(
      `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u-old', 'A', 'a@example.test', 1, '${CREATED}', '${CREATED}');`,
    )
    expect(sqlite.prepare('SELECT * FROM instance_settings').all()).toEqual([
      {
        id: 'instance',
        signups: 'open',
        allowed_domains: '[]',
        org_creation: 'anyone',
        require_second_step: 0,
        disabled_features: '[]',
        setup_at: null,
        updated_at: null,
        updated_by: null,
      },
    ])
    expect(sqlite.prepare('SELECT instanceOwner FROM user').all()).toEqual([{ instanceOwner: 0 }])
  })

  it('renames an organization that took the page’s slug, with a suffix when the plain name is taken', () => {
    const slugs = (sqlite: Database.Database) =>
      sqlite.prepare('SELECT id, slug FROM organization ORDER BY id').all()

    expect(slugs(migrated(org('Org_1', 'instance') + org('org-2', 'acme')))).toEqual([
      { id: 'Org_1', slug: 'instance-org' },
      { id: 'org-2', slug: 'acme' },
    ])
    expect(slugs(migrated(org('Org_1', 'instance') + org('org-2', 'instance-org')))).toEqual([
      { id: 'Org_1', slug: expect.stringMatching(/^instance-[0-9a-f]{8}$/) },
      { id: 'org-2', slug: 'instance-org' },
    ])
  })
})

describe('instance-settings migration (pg)', () => {
  async function migrated(seed: string) {
    const client = new PGlite()
    const db = drizzlePg(client)
    await migratePg(db, { migrationsFolder: folderBefore(PG_FOLDER) })
    await client.exec(seed)
    await migratePg(db, { migrationsFolder: PG_FOLDER })
    return client
  }
  const org = (id: string, slug: string) =>
    `INSERT INTO organization (id, name, slug) VALUES ('${id}', 'W', '${slug}');`

  it('seeds the one settings row open and marks no existing account owner', async () => {
    const client = await migrated(
      `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES ('u-old', 'A', 'a@example.test', true, '${CREATED}', '${CREATED}');`,
    )
    expect((await client.query('SELECT * FROM instance_settings')).rows).toEqual([
      {
        id: 'instance',
        signups: 'open',
        allowed_domains: '[]',
        org_creation: 'anyone',
        require_second_step: false,
        disabled_features: '[]',
        setup_at: null,
        updated_at: null,
        updated_by: null,
      },
    ])
    expect((await client.query('SELECT instance_owner FROM "user"')).rows).toEqual([
      { instance_owner: false },
    ])
  })

  it('renames an organization that took the page’s slug, with a suffix when the plain name is taken', async () => {
    const slugs = async (client: PGlite) =>
      (await client.query('SELECT id, slug FROM organization ORDER BY id')).rows

    expect(await slugs(await migrated(org('Org_1', 'instance') + org('org-2', 'acme')))).toEqual([
      { id: 'Org_1', slug: 'instance-org' },
      { id: 'org-2', slug: 'acme' },
    ])
    expect(
      await slugs(await migrated(org('Org_1', 'instance') + org('org-2', 'instance-org'))),
    ).toEqual([
      { id: 'Org_1', slug: expect.stringMatching(/^instance-[0-9a-f]{8}$/) },
      { id: 'org-2', slug: 'instance-org' },
    ])
  })
})
