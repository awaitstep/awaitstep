import { afterEach, expect } from 'vitest'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/better-sqlite3'
import { migrate as migrateSqlite } from 'drizzle-orm/better-sqlite3/migrator'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { migrate as migratePg } from 'drizzle-orm/pglite/migrator'
import { PG_FOLDER, SQLITE_FOLDER } from './migration-folders.js'

const temps: string[] = []
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/**
 * A copy of a migrations folder with the journal cut off before `tag`, or
 * after it with `including`. Removed after each test.
 */
export function folderBefore(folder: string, tag: string, including = false): string {
  const dir = mkdtempSync(join(tmpdir(), 'awaitstep-migrations-'))
  temps.push(dir)
  cpSync(folder, dir, { recursive: true })
  const journalPath = join(dir, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
  const index = journal.entries.findIndex((entry) => entry.tag.endsWith(`_${tag}`))
  expect(index, `migration ${tag} is in the journal`).toBeGreaterThan(0)
  journal.entries = journal.entries.slice(0, including ? index + 1 : index)
  writeFileSync(journalPath, JSON.stringify(journal))
  return dir
}

/**
 * A SQLite database migrated to just before `tag`, to be seeded with raw SQL.
 * `migrateRest` runs the remaining migrations; `migrateThrough` stops after `tag`.
 */
export function sqliteBefore(tag: string, options: { foreignKeys?: boolean } = {}) {
  const sqlite = new Database(':memory:')
  if (options.foreignKeys) sqlite.pragma('foreign_keys = ON')
  const db = drizzleSqlite(sqlite)
  migrateSqlite(db, { migrationsFolder: folderBefore(SQLITE_FOLDER, tag) })
  return {
    sqlite,
    migrateRest: () => migrateSqlite(db, { migrationsFolder: SQLITE_FOLDER }),
    migrateThrough: () =>
      migrateSqlite(db, { migrationsFolder: folderBefore(SQLITE_FOLDER, tag, true) }),
  }
}

/**
 * A PGlite database migrated to just before `tag`, to be seeded with raw SQL.
 * `migrateRest` runs the remaining migrations; `migrateThrough` stops after `tag`.
 */
export async function pgBefore(tag: string) {
  const client = new PGlite()
  const db = drizzlePg(client)
  await migratePg(db, { migrationsFolder: folderBefore(PG_FOLDER, tag) })
  return {
    client,
    migrateRest: () => migratePg(db, { migrationsFolder: PG_FOLDER }),
    migrateThrough: () => migratePg(db, { migrationsFolder: folderBefore(PG_FOLDER, tag, true) }),
  }
}
