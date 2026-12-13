import { aliasedTable, sql, type SQL } from 'drizzle-orm'
import { aliasedFrom, type Dialect } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export interface NewestOf {
  /** The table the page lists (runs, deployments), and a name for its second reading. */
  child: AnyTable
  alias: string
  /** That table's parent column, as a key of it (`workflowId`). */
  parentKey: string
  /** The parent row's id, in the statement around it. */
  parentId: SQL | unknown
  /** How many rows the page takes. */
  take: number
  /** Where the page before ended. */
  cursor?: { timestamp: string; id: string } | null
}

/**
 * How a "newest first" page over many parents joins its rows to their parent.
 *
 * On SQLite each parent gives only its own newest `take` rows, read from the
 * new end of its (parent, created_at) index. A page holds `take` rows at
 * most, so none can come from further back in any one parent, and the
 * statement reads parents × take rows where the plain join reads every row
 * under them before sorting: D1 bills by the row read. The parent column is
 * left out of the join on purpose, so the rows are reached by their ids.
 *
 * Postgres plans the plain join well and has no such bill: it keeps it.
 */
export function joinsNewestOf(dialect: Dialect, of: NewestOf): SQL {
  if (dialect === 'pg') return sql`${of.child[of.parentKey]} = ${of.parentId}`
  const again = aliasedTable(of.child, of.alias)
  const before = of.cursor
    ? sql` and (${again.createdAt} < ${of.cursor.timestamp} or (${again.createdAt} = ${of.cursor.timestamp} and ${again.id} < ${of.cursor.id}))`
    : sql``
  return sql`${of.child.id} in (select ${again.id} from ${aliasedFrom(again)} where ${again[of.parentKey]} = ${of.parentId}${before} order by ${again.createdAt} desc, ${again.id} desc limit ${of.take})`
}
