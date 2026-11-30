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

// /ext is a page (your account's extension pages): an organization that had
// taken the slug is renamed, so its pages stay reachable.

const SQLITE_FOLDER = fileURLToPath(new URL('../../drizzle/sqlite', import.meta.url))
const PG_FOLDER = fileURLToPath(new URL('../../drizzle/pg', import.meta.url))
const TAG = 'ext_slug'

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

describe('ext slug migration (sqlite)', () => {
  function slugsAfter(seed: string) {
    const sqlite = new Database(':memory:')
    const db = drizzleSqlite(sqlite)
    migrateSqlite(db, { migrationsFolder: folderBefore(SQLITE_FOLDER) })
    sqlite.exec(seed)
    migrateSqlite(db, { migrationsFolder: SQLITE_FOLDER })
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
    const client = new PGlite()
    const db = drizzlePg(client)
    await migratePg(db, { migrationsFolder: folderBefore(PG_FOLDER) })
    await client.exec(seed)
    await migratePg(db, { migrationsFolder: PG_FOLDER })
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
