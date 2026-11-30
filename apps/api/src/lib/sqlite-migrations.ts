/** The part of a better-sqlite3 connection the migration guard uses. */
export interface PragmaConnection {
  pragma(source: string): unknown
  prepare(source: string): { get(): unknown }
}

interface ForeignKeyViolation {
  table: string
  parent: string
}

/**
 * Runs SQLite migrations with foreign keys off for the connection, then
 * checks every reference. Drizzle applies each migration in a transaction,
 * where a migration's own `PRAGMA foreign_keys=OFF` does nothing; with them
 * on, the `DROP TABLE` in a table rebuild deletes every row that cascades
 * from the dropped table.
 *
 * The check runs only when a migration was applied (each one records itself,
 * so the connection's change count moves): a start with nothing to migrate
 * doesn't scan the database, and an orphan left by hand isn't blamed on an
 * upgrade that didn't happen.
 */
export function migrateWithForeignKeysOff(sqlite: PragmaConnection, run: () => void): void {
  sqlite.pragma('foreign_keys = OFF')
  try {
    const before = changeCount(sqlite)
    run()
    if (changeCount(sqlite) === before) return
    const broken = sqlite.pragma('foreign_key_check') as ForeignKeyViolation[]
    const first = broken[0]
    if (first) {
      throw new Error(
        `After migrating, ${broken.length} row(s) point at rows that do not exist (first: ${first.table} → ${first.parent}). Restore the backup taken before this upgrade.`,
      )
    }
  } finally {
    sqlite.pragma('foreign_keys = ON')
  }
}

function changeCount(sqlite: PragmaConnection): number {
  return (sqlite.prepare('SELECT total_changes() AS n').get() as { n: number }).n
}
