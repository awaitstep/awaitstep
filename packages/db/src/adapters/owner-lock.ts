import { sql, type SQL } from 'drizzle-orm'
import type { Dialect } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/**
 * The first statement of a unit that may take an organization's owner away. Postgres shows each statement
 * of a transaction what had committed when it began, so two owners going at once would each still count the
 * other: the second waits here until the first is done, and then counts who is left. In id order, so two
 * units that name several organizations never wait for each other. SQLite and D1 run units one at a time.
 */
export function lockOrganizations(
  dialect: Dialect,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  organization: AnyTable,
  which: SQL,
) {
  const rows = tx.select({ id: organization.id }).from(organization).where(which)
  // By byte, as the image sweep locks the same rows, whatever the database's own collation.
  return dialect === 'pg'
    ? rows.orderBy(sql`${organization.id} collate "C"`).for('no key update')
    : rows
}
