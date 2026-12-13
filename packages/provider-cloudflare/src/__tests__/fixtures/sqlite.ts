import type { Sql } from '../../runtime/tracker/run-storage.js'

interface Statement {
  all(...bindings: unknown[]): unknown[]
  run(...bindings: unknown[]): { changes: number | bigint }
}
interface Database {
  prepare(query: string): Statement
}

// Node's own SQLite, reached this way because the bundler does not know the module by name.
const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as unknown as {
  DatabaseSync: new (path: string) => Database
}

export interface CountedSql extends Sql {
  /** Rows written by statements so far: what Cloudflare bills a Durable Object's SQLite by. */
  written: number
  /** Tables made so far. */
  tables: number
  rows<T>(query: string, ...bindings: unknown[]): T[]
}

/** A SQLite database in memory behind the part of a Durable Object's `sql` the tracker uses, counting writes. */
export function countedSql(): CountedSql {
  const db = new DatabaseSync(':memory:')
  const sql: CountedSql = {
    written: 0,
    tables: 0,
    rows: <T>(query: string, ...bindings: unknown[]) =>
      db.prepare(query).all(...bindings).map((row) => ({ ...(row as object) })) as T[], // prettier-ignore
    exec(query, ...bindings) {
      const statement = db.prepare(query)
      if (/^\s*select/i.test(query)) {
        const rows = statement.all(...bindings).map((row) => ({ ...(row as object) }))
        return Object.assign(rows, { toArray: () => rows })
      }
      const { changes } = statement.run(...bindings)
      if (/^\s*create table/i.test(query)) sql.tables++
      else sql.written += Number(changes)
      const none: unknown[] = []
      return Object.assign(none, { toArray: () => none })
    },
  }
  return sql
}
