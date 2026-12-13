import { resolve } from 'node:path'
import { INSTANCE_MIGRATIONS } from '@awaitstep/db/self-host'
import { migrateWithForeignKeysOff } from '../lib/sqlite-migrations.js'

/**
 * Applies the instance tables' own migrations, after the core ones: a
 * self-hosted Node entry's database only. Their own migrations table keeps
 * them apart from the core track.
 */
export async function migrateInstanceTables(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- either dialect's drizzle instance
  drizzleDb: any,
  dialect: 'pg' | 'sqlite',
  appRoot: string,
): Promise<void> {
  const track = INSTANCE_MIGRATIONS[dialect]
  const options = {
    migrationsFolder: resolve(appRoot, track.folder),
    migrationsTable: track.table,
  }
  if (dialect === 'pg') {
    const { migrate } = await import('drizzle-orm/node-postgres/migrator')
    await migrate(drizzleDb, options)
    return
  }
  const { migrate } = await import('drizzle-orm/better-sqlite3/migrator')
  migrateWithForeignKeysOff(drizzleDb.$client, () => migrate(drizzleDb, options))
}
