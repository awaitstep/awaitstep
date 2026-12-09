import { getTableColumns, is, SQL, sql, type Column } from 'drizzle-orm'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/**
 * Writes `row` only if `condition` matches a row of `from` — one
 * `INSERT … SELECT … WHERE … RETURNING`, so the check and the write cannot be
 * split by a concurrent change, and cost one round trip. `condition` must
 * match at most one row (a primary-key lookup), or the row is written once
 * per match. False when nothing matched. Only the new row's id comes back:
 * the caller already holds what it wrote.
 *
 * Every column is bound with its own encoder, so booleans and dates reach
 * each driver the way a plain insert would send them.
 */
export async function insertWhere(
  db: AnyTable,
  table: AnyTable,
  row: Record<string, unknown>,
  from: AnyTable,
  condition: SQL,
): Promise<boolean> {
  const rows: unknown[] = await insertWhereQuery(db, table, row, from, condition)
  return rows.length > 0
}

/** `insertWhere`'s statement, not yet run: for a batch that must write several statements atomically. */
export function insertWhereQuery(
  db: AnyTable,
  table: AnyTable,
  row: Record<string, unknown>,
  from: AnyTable,
  condition: SQL,
  options: { skipExisting?: boolean } = {},
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drizzle's pending insert, run by `await` or a batch
): any {
  const insert = db
    .insert(table)
    .select(db.select(boundFields(table, row)).from(from).where(condition))
  // A row some concurrent writer already put there is left as it is.
  return (options.skipExisting ? insert.onConflictDoNothing() : insert).returning({ id: table.id })
}

/**
 * `row`'s values as the select list of an `INSERT … SELECT`, one bound
 * parameter per column of `table` so each reaches the driver the way a plain
 * insert would send it.
 */
export function boundFields(table: AnyTable, row: Record<string, unknown>): Record<string, SQL> {
  return Object.fromEntries(
    Object.entries(getTableColumns(table) as Record<string, Column>).map(([key, column]) => [
      key,
      row[key] == null ? unset(row[key], column) : sql`${sql.param(row[key], column)}`,
    ]),
  )
}

/**
 * What a column the row leaves out is written as. An `INSERT … SELECT` names every column, so the database
 * never applies a default itself: a column that must have a value gets its own default here, as a plain
 * insert would give it. Everything else is null, which bypasses the encoder: some map it to a value (a
 * boolean to 0).
 */
function unset(value: unknown, column: Column): SQL {
  const fallback: unknown = column.default
  if (value !== undefined || !column.notNull || fallback === undefined) return sql`null`
  return is(fallback, SQL) ? fallback : sql`${sql.param(fallback, column)}`
}
