import { describe, it, expect, vi } from 'vitest'

// PGlite migrates a fresh database per test; under a parallel `pnpm test` that
// runs past vitest's 5s default.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/better-sqlite3'
import { migrate as migrateSqlite } from 'drizzle-orm/better-sqlite3/migrator'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { migrate as migratePg } from 'drizzle-orm/pglite/migrator'
import { INSTANCE_MIGRATIONS } from '../index.js'

// The instance tables are a self-hosted install's alone: the core track (all a
// hosted service applies) leaves no trace of them, and the instance track,
// applied after it, arrives with one row at its open defaults and no owner.

const folder = (path: string) => fileURLToPath(new URL(`../../../drizzle/${path}`, import.meta.url))
const CORE = { sqlite: folder('sqlite'), pg: folder('pg') }
const INSTANCE = { sqlite: folder('self-host/sqlite'), pg: folder('self-host/pg') }
const CREATED = '2026-10-01T08:30:00.000Z'

const SETTINGS_ROW = {
  id: 'instance',
  signups: 'open',
  allowed_domains: '[]',
  org_creation: 'anyone',
  disabled_features: '[]',
  registry_url: null,
  setup_at: null,
  updated_at: null,
  updated_by: null,
}

describe('instance track (sqlite)', () => {
  function core() {
    const sqlite = new Database(':memory:')
    migrateSqlite(drizzleSqlite(sqlite), { migrationsFolder: CORE.sqlite })
    return sqlite
  }
  function withInstance(sqlite: Database.Database) {
    migrateSqlite(drizzleSqlite(sqlite), {
      migrationsFolder: INSTANCE.sqlite,
      migrationsTable: INSTANCE_MIGRATIONS.sqlite.table,
    })
    return sqlite
  }
  const names = (sqlite: Database.Database, sql: string) =>
    (sqlite.prepare(sql).all() as { name: string }[]).map((row) => row.name)

  it('leaves no instance table or column on a database with only the core track', () => {
    const sqlite = core()
    expect(names(sqlite, "SELECT name FROM sqlite_master WHERE name LIKE 'instance%'")).toEqual([])
    expect(names(sqlite, "SELECT name FROM pragma_table_info('user')")).not.toContain(
      'instanceOwner',
    )
  })

  it('seeds the one settings row open with no owner, recorded in its own table', () => {
    const sqlite = core()
    sqlite.exec(
      `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u-old', 'A', 'a@example.test', 1, '${CREATED}', '${CREATED}');`,
    )
    withInstance(sqlite)
    expect(sqlite.prepare('SELECT * FROM instance_settings').all()).toEqual([
      { ...SETTINGS_ROW, require_second_step: 0, audit_log: 1 },
    ])
    expect(sqlite.prepare('SELECT * FROM instance_owners').all()).toEqual([])
    expect(sqlite.prepare('SELECT hash FROM __drizzle_migrations_instance').all()).toHaveLength(1)
  })

  it('applies over tables an earlier build made, keeping their row', () => {
    const sqlite = core()
    sqlite.exec(
      "CREATE TABLE instance_settings (id text PRIMARY KEY NOT NULL, signups text DEFAULT 'open' NOT NULL, allowed_domains text DEFAULT '[]' NOT NULL, org_creation text DEFAULT 'anyone' NOT NULL, require_second_step integer DEFAULT false NOT NULL, disabled_features text DEFAULT '[]' NOT NULL, audit_log integer DEFAULT true NOT NULL, registry_url text, setup_at text, updated_at text, updated_by text); INSERT INTO instance_settings (id, signups) VALUES ('instance', 'invited');",
    )
    withInstance(sqlite)
    expect(sqlite.prepare('SELECT id, signups FROM instance_settings').all()).toEqual([
      { id: 'instance', signups: 'invited' },
    ])
  })
})

describe('instance track (pg)', () => {
  async function core() {
    const client = new PGlite()
    await migratePg(drizzlePg(client), { migrationsFolder: CORE.pg })
    return client
  }
  async function withInstance(client: PGlite) {
    await migratePg(drizzlePg(client), {
      migrationsFolder: INSTANCE.pg,
      migrationsTable: INSTANCE_MIGRATIONS.pg.table,
    })
    return client
  }
  const user = (id: string) =>
    `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES ('${id}', 'A', '${id}@example.test', true, '${CREATED}', '${CREATED}');`

  it('leaves no instance table or column on a database with only the core track', async () => {
    const client = await core()
    const tables = await client.query(
      "SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'instance%'",
    )
    expect(tables.rows).toEqual([])
    const columns = await client.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'user' AND column_name LIKE '%instance%owner%'",
    )
    expect(columns.rows).toEqual([])
  })

  it('seeds the one settings row open with no owner', async () => {
    const client = await core()
    await client.exec(user('u-old'))
    await withInstance(client)
    expect((await client.query('SELECT * FROM instance_settings')).rows).toEqual([
      { ...SETTINGS_ROW, require_second_step: false, audit_log: true },
    ])
    expect((await client.query('SELECT * FROM instance_owners')).rows).toEqual([])
  })

  it('moves owners off an earlier build’s user column and drops it', async () => {
    const client = await core()
    await client.exec(
      `ALTER TABLE "user" ADD COLUMN "instance_owner" boolean DEFAULT false NOT NULL; ${user('u-a')} ${user('u-b')} UPDATE "user" SET instance_owner = true WHERE id = 'u-b';`,
    )
    await withInstance(client)
    expect((await client.query('SELECT user_id FROM instance_owners')).rows).toEqual([
      { user_id: 'u-b' },
    ])
    const columns = await client.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'user' AND column_name = 'instance_owner'",
    )
    expect(columns.rows).toEqual([])
  })
})
