import { describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { migrateWithForeignKeysOff } from '../lib/sqlite-migrations.js'

const fixture = (name: string) =>
  fileURLToPath(new URL(`./fixtures/sqlite-rebuild/${name}`, import.meta.url))

function connection(): Database.Database {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  return sqlite
}

function children(sqlite: Database.Database): unknown[] {
  return sqlite.prepare('SELECT id, parent_id FROM child').all()
}

describe('migrateWithForeignKeysOff', () => {
  it("keeps the rows that cascade from a rebuilt table, which the migration's own PRAGMA cannot", () => {
    const plain = connection()
    migrate(drizzle(plain), { migrationsFolder: fixture('rebuild') })
    expect(children(plain)).toEqual([])

    const guarded = connection()
    migrateWithForeignKeysOff(guarded, () =>
      migrate(drizzle(guarded), { migrationsFolder: fixture('rebuild') }),
    )
    expect(children(guarded)).toEqual([{ id: 'c', parent_id: 'p' }])
    expect(guarded.pragma('foreign_keys', { simple: true })).toBe(1)
  })

  it('refuses to start on a database left with broken references, and turns foreign keys back on', () => {
    const sqlite = connection()
    expect(() =>
      migrateWithForeignKeysOff(sqlite, () =>
        migrate(drizzle(sqlite), { migrationsFolder: fixture('orphan') }),
      ),
    ).toThrow('1 row(s) point at rows that do not exist (first: child → parent)')
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1)
  })

  it('leaves a database alone when there is nothing to migrate, even with an orphan made by hand', () => {
    const sqlite = connection()
    const folder = fixture('rebuild')
    migrateWithForeignKeysOff(sqlite, () => migrate(drizzle(sqlite), { migrationsFolder: folder }))
    sqlite.pragma('foreign_keys = OFF')
    sqlite.exec("INSERT INTO child (id, parent_id) VALUES ('lost', 'gone')")
    sqlite.pragma('foreign_keys = ON')

    expect(() =>
      migrateWithForeignKeysOff(sqlite, () =>
        migrate(drizzle(sqlite), { migrationsFolder: folder }),
      ),
    ).not.toThrow()
  })
})
