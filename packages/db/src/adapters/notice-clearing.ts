import { and, eq, or, sql, type SQL } from 'drizzle-orm'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any

/** Notifications to take back with a write: the organization's whose group key starts with one of `prefixes`. */
export interface NoticesToClear {
  organizationId: string
  prefixes: string[]
}

/**
 * The delete of those notifications, not yet run, for the unit of the write
 * that makes them stale. Compared with `substr`, not `like`, so `_` and `%`
 * in an id are plain characters. With `onlyIf`, nothing goes unless it holds
 * when the statement runs.
 */
export function clearNoticesQuery(
  tx: AnyDb,
  notifications: AnyDb,
  { organizationId, prefixes }: NoticesToClear,
  onlyIf?: SQL,
) {
  const n = notifications
  return tx
    .delete(n)
    .where(
      and(
        eq(n.organizationId, organizationId),
        or(
          ...prefixes.map((prefix) => sql`substr(${n.groupKey}, 1, ${prefix.length}) = ${prefix}`),
        ),
        onlyIf,
      ),
    )
    .returning({ id: n.id })
}
