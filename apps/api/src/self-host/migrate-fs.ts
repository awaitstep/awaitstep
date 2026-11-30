import { resolve } from 'node:path'
import { INSTANCE_MIGRATIONS } from '@awaitstep/db/self-host'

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
  migrate(drizzleDb, options)
  carryOverSqliteOwners(drizzleDb.$client)
}

interface SqliteClient {
  prepare(sql: string): { all(): unknown[]; run(): unknown }
  transaction(fn: () => void): () => void
}

/**
 * A database made by an earlier build kept owners in `user.instanceOwner`
 * (the pg track moves its `instance_owner` in SQL; SQLite can't test for a
 * column there). They move to `instance_owners`, and the column goes.
 */
export function carryOverSqliteOwners(client: SqliteClient): void {
  const columns = client.prepare(`SELECT name FROM pragma_table_info('user')`).all() as {
    name: string
  }[]
  if (!columns.some((column) => column.name === 'instanceOwner')) return
  client.transaction(() => {
    client
      .prepare(
        `INSERT OR IGNORE INTO instance_owners (user_id, created_at)
         SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM user WHERE instanceOwner = 1`,
      )
      .run()
    client.prepare('ALTER TABLE user DROP COLUMN instanceOwner').run()
  })()
}
