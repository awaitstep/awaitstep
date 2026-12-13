import { fileURLToPath } from 'node:url'
import { migrate as migrateSqlite } from 'drizzle-orm/better-sqlite3/migrator'
import { migrate as migratePg } from 'drizzle-orm/pglite/migrator'
import { migrate as migrateD1 } from 'drizzle-orm/d1/migrator'
import {
  d1Harness,
  pgHarness,
  sqliteHarness,
  type Harness,
} from '../../../__tests__/fixtures/workspaces-db.js'
import { InstanceStore } from '../../store.js'
import * as pgInstance from '../../schema/pg.js'
import * as sqliteInstance from '../../schema/sqlite.js'
import { INSTANCE_MIGRATIONS } from '../../index.js'

const TRACK = (dialect: 'pg' | 'sqlite') =>
  fileURLToPath(new URL(`../../../../drizzle/self-host/${dialect}`, import.meta.url))

export interface InstanceHarness extends Harness {
  store: InstanceStore
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  instance: Record<'instanceSettings' | 'instanceOwners' | 'instanceOwnerInvites', any>
  dispose?: () => Promise<void>
}

/** A core harness with the instance track applied after the core one, as a self-hosted entry does. */
export async function sqliteInstanceHarness(): Promise<InstanceHarness> {
  const h = await sqliteHarness()
  migrateSqlite(h.db, {
    migrationsFolder: TRACK('sqlite'),
    migrationsTable: INSTANCE_MIGRATIONS.sqlite.table,
  })
  return { ...h, store: new InstanceStore(h.db, 'sqlite'), instance: sqliteInstance }
}

export async function pgInstanceHarness(): Promise<InstanceHarness> {
  const h = await pgHarness()
  await migratePg(h.db, {
    migrationsFolder: TRACK('pg'),
    migrationsTable: INSTANCE_MIGRATIONS.pg.table,
  })
  return { ...h, store: new InstanceStore(h.db, 'pg'), instance: pgInstance }
}

export async function d1InstanceHarness(): Promise<InstanceHarness> {
  const h = await d1Harness()
  await migrateD1(h.db, {
    migrationsFolder: TRACK('sqlite'),
    migrationsTable: INSTANCE_MIGRATIONS.sqlite.table,
  })
  return { ...h, store: new InstanceStore(h.db, 'sqlite'), instance: sqliteInstance }
}
