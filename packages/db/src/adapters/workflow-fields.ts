import { aliasedTable, sql, type SQL } from 'drizzle-orm'
import { aliasedFrom, jsonArrayOf, type Dialect } from './json-array.js'
import { liveOnItsAccount } from './live-deployment.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

// The subqueries over one workflow that its API summary and its own page
// both select.

/**
 * How long a run took, in milliseconds: a call's own measured time (null where it was not measured), and a
 * workflow run's last update less its start, as the run lists read it. Nothing measures a workflow run.
 */
function tookMs(dialect: Dialect, wf: AnyTable, r: AnyTable): SQL {
  // On Postgres not an integer, which a run of 25 days would overflow, nor a bigint, which its driver gives as text.
  const spanMs =
    dialect === 'pg'
      ? sql`cast(round(extract(epoch from (${r.updatedAt} - ${r.createdAt})) * 1000) as double precision)`
      : sql`cast(round((julianday(${r.updatedAt}) - julianday(${r.createdAt})) * 86400000) as integer)`
  return sql`(case when ${wf.kind} = 'script' then ${r.durationMs} else ${spanMs} end)`
}

/**
 * A run's time since `since`, by nearest rank over the runs that finished
 * well: a failed run's time says how soon it failed, not how long it takes.
 */
export function tookPercentile(
  dialect: Dialect,
  t: { workflowRuns: AnyTable },
  wf: AnyTable,
  since: string,
  q: 50 | 95,
): SQL {
  const r = aliasedTable(t.workflowRuns, 'wftr')
  const took = sql`(select ${tookMs(dialect, wf, r)} as ms from ${aliasedFrom(r)} where ${r.workflowId} = ${wf.id} and ${r.createdAt} >= ${since} and ${r.status} = 'complete') d`
  // A negative time is two clocks disagreeing, not a run's length.
  const timed = sql`(select d.ms as ms, row_number() over (order by d.ms) as rn, count(*) over () as n from ${took} where d.ms >= 0) t`
  return sql`(select t.ms from ${timed} where t.rn = (t.n * ${sql.raw(String(q))} + 99) / 100)`
}

/**
 * Each account's live deployment, the library versions it bundled, and
 * the item's latest published version where the two differ. Items stay
 * within the workflow's reach (its project, its workspace or the
 * project's own), so a workflow moved to another workspace does not name
 * the old workspace's items; a deleted item or account drops out.
 */
export function libraryUpdatesOf(
  dialect: Dialect,
  t: {
    deployments: AnyTable
    connections: AnyTable
    deploymentLibraryVersions: AnyTable
    libraryItems: AnyTable
    libraryVersions: AnyTable
  },
  wf: AnyTable,
  p: AnyTable,
  // The caller's own rule where its statement already knows what is live.
  isLive?: (d: AnyTable) => SQL,
): SQL {
  const d = aliasedTable(t.deployments, 'wfld')
  const newer = aliasedTable(t.deployments, 'wfln')
  const c = aliasedTable(t.connections, 'wflc')
  const dl = aliasedTable(t.deploymentLibraryVersions, 'wfdl')
  const i = aliasedTable(t.libraryItems, 'wfli')
  const v = aliasedTable(t.libraryVersions, 'wflv')
  const v2 = aliasedTable(t.libraryVersions, 'wflv2')
  const inner = sql`select ${i.id} as item_id, case when ${i.kind} = 'module' then ${i.slug} else ${i.name} end as name, ${i.kind} as kind, ${v.version} as latest, ${dl.version} as runs, ${c.id} as account_id, ${c.name} as account_name from ${aliasedFrom(d)} inner join ${aliasedFrom(c)} on ${c.id} = ${d.connectionId} and ${c.organizationId} = ${p.organizationId} inner join ${aliasedFrom(dl)} on ${dl.deploymentId} = ${d.id} inner join ${aliasedFrom(i)} on ${i.id} = ${dl.itemId} and ${i.projectId} = ${wf.projectId} and coalesce(${i.workspaceId}, '') in (coalesce(${wf.workspaceId}, ''), '') inner join ${aliasedFrom(v)} on ${v.itemId} = ${i.id} and ${v.seq} = (select max(${v2.seq}) from ${aliasedFrom(v2)} where ${v2.itemId} = ${i.id}) where ${d.workflowId} = ${wf.id} and ${isLive ? isLive(d) : liveOnItsAccount(d, newer)} and ${v.version} <> ${dl.version}`
  const list = jsonArrayOf(
    dialect,
    {
      itemId: sql`x.item_id`,
      name: sql`x.name`,
      kind: sql`x.kind`,
      latest: sql`x.latest`,
      runs: sql`x.runs`,
      accountId: sql`x.account_id`,
      accountName: sql`x.account_name`,
    },
    sql`x.name, x.item_id, x.account_name, x.account_id`,
  )
  return sql`(select ${list} from (${inner}) x)`
}
