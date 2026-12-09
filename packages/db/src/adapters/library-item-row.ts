import { eq } from 'drizzle-orm'
import type { Dialect } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any

/**
 * The first statement of a unit that changes a library item's working copy,
 * versions or usage rows: on Postgres it holds the item's row, so one item's
 * units run one after the other and each statement judges its conditions on
 * what the one before left. Nothing on SQLite and D1, which already run one
 * write at a time. `no key update`: the next unit waits, not the inserts
 * whose foreign key reads the row.
 */
export function holdLibraryItem(
  tx: AnyDb,
  dialect: Dialect,
  items: AnyDb,
  itemId: string,
): unknown[] {
  if (dialect !== 'pg') return []
  return [tx.select({ id: items.id }).from(items).where(eq(items.id, itemId)).for('no key update')]
}
