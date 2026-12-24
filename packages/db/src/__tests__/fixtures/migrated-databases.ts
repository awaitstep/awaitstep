import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import Database from 'better-sqlite3'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/better-sqlite3'
import { migrate as migrateSqlite } from 'drizzle-orm/better-sqlite3/migrator'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { migrate as migratePg } from 'drizzle-orm/pglite/migrator'
import { migrate as migrateD1 } from 'drizzle-orm/d1/migrator'
import { Miniflare } from 'miniflare'
import type { TestProject } from 'vitest/node'
import { createD1DrizzleDb } from '../../d1.js'
import { PG_FOLDER, SQLITE_FOLDER } from './migration-folders.js'

/** Where a run keeps its migrated databases, and the copies tests make of the D1 one. */
export interface MigratedDatabases {
  sqlite: string
  pg: string
  d1: string
  copies: string
}

declare module 'vitest' {
  export interface ProvidedContext {
    migrated: MigratedDatabases
  }
}

// Runs once per test run, before any test file. Migrating a fresh database takes seconds on
// Postgres and D1, and nearly every test wants its own: each dialect is migrated here once,
// through the real migrations, and the harnesses in workspaces-db.ts start from a copy.
// Watch mode doesn't run it again: restart it after changing a migration.
export default async function setup(project: TestProject) {
  const dir = mkdtempSync(join(tmpdir(), 'awaitstep-migrated-'))
  const migrated: MigratedDatabases = {
    sqlite: join(dir, 'sqlite.db'),
    pg: join(dir, 'pg.tar'),
    d1: join(dir, 'd1'),
    copies: join(dir, 'copies'),
  }
  const cleanUp = () => rmSync(dir, { recursive: true, force: true })
  try {
    mkdirSync(migrated.copies)
    saveSqlite(migrated.sqlite)
    await savePg(migrated.pg)
    await saveD1(migrated.d1)
  } catch (error) {
    cleanUp()
    // Vitest fails to print an error thrown here, which would hide which migration broke.
    process.stderr.write(`Migrating the test databases failed:\n${inspect(error)}\n`)
    throw error
  }
  project.provide('migrated', migrated)
  return cleanUp
}

function saveSqlite(file: string) {
  const sqlite = new Database(':memory:')
  try {
    sqlite.pragma('foreign_keys = ON')
    migrateSqlite(drizzleSqlite(sqlite), { migrationsFolder: SQLITE_FOLDER })
    writeFileSync(file, sqlite.serialize())
  } finally {
    sqlite.close()
  }
}

async function savePg(file: string) {
  const client = new PGlite()
  try {
    await migratePg(drizzlePg(client), { migrationsFolder: PG_FOLDER })
    const dump = await client.dumpDataDir('none')
    writeFileSync(file, Buffer.from(await dump.arrayBuffer()))
  } finally {
    await client.close()
  }
}

async function saveD1(dir: string) {
  const mf = new Miniflare({
    modules: true,
    script: 'export default {}',
    d1Databases: ['DB'],
    d1Persist: dir,
  })
  try {
    const db = createD1DrizzleDb(await mf.getD1Database('DB'))
    await migrateD1(db, { migrationsFolder: SQLITE_FOLDER })
  } finally {
    await mf.dispose()
  }
}
