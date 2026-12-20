import { aliasedTable, and, eq, gte, inArray, or, sql, type SQL } from 'drizzle-orm'
import { IN_FLIGHT_DEPLOYMENT_STATUSES, STALE_DEPLOY_MS } from '../deployment-status.js'
import { aliasedFrom, jsonArrayOfValues, type Dialect } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/** The tables the rule reads. */
export interface StillDeployedTables {
  deployments: AnyTable
  connections: AnyTable
  workflows: AnyTable
  projects: AnyTable
}

/** What is being deleted or moved: the deploys looked at are the ones that would be left without it. */
export type DeployedWithin =
  | { workflowId: string }
  | { workspaceId: string }
  | { projectId: string }
  | { connectionId: string }

interface Aliases {
  d: AnyTable
  w: AnyTable
  p: AnyTable
  c: AnyTable
}

function aliases(t: StillDeployedTables): Aliases {
  return {
    d: aliasedTable(t.deployments, 'sdd'),
    w: aliasedTable(t.workflows, 'sdw'),
    p: aliasedTable(t.projects, 'sdp'),
    c: aliasedTable(t.connections, 'sdc'),
  }
}

/**
 * `from … where …` of the deploys in `within` whose Worker may be running on its account: one that went
 * live and was not taken down since, or one still on its way, which ends live whatever becomes of its rows
 * meanwhile. A deploy left running by a server that stopped is not on its way (`STALE_DEPLOY_MS`).
 *
 * Only on an account of the workflow's own organization, as a take down requires: a refusal this rule gives
 * is always one a take down lifts. A deploy on an account that was deleted, or left behind when its project
 * moved, can be taken down from nowhere and holds nothing back.
 */
function rows({ d, w, p, c }: Aliases, within: DeployedWithin, now: number): SQL {
  const scope =
    'workflowId' in within
      ? eq(d.workflowId, within.workflowId)
      : 'workspaceId' in within
        ? eq(w.workspaceId, within.workspaceId)
        : 'projectId' in within
          ? eq(w.projectId, within.projectId)
          : eq(d.connectionId, within.connectionId)
  return sql`from ${aliasedFrom(d)} inner join ${aliasedFrom(w)} on ${eq(w.id, d.workflowId)} inner join ${aliasedFrom(p)} on ${eq(p.id, w.projectId)} inner join ${aliasedFrom(c)} on ${and(eq(c.id, d.connectionId), eq(c.organizationId, p.organizationId))} where ${and(scope, mayBeRunning(d, now))}`
}

/**
 * A deployment row (`d`, the deployments table or an alias of it) whose Worker may be running: it went
 * live and was not taken down since, or it is still on its way. For a statement that names the deploys
 * itself; {@link stillDeployed} is the whole rule.
 */
export function mayBeRunning(d: AnyTable, now = Date.now()): SQL {
  const onItsWay = and(
    inArray(d.status, [...IN_FLIGHT_DEPLOYMENT_STATUSES]),
    gte(d.startedAt, new Date(now - STALE_DEPLOY_MS).toISOString()),
  )
  return or(eq(d.status, 'success'), onItsWay) as SQL
}

/**
 * Something in `within` is still deployed: the one rule every delete and move that would leave a Worker
 * running with nothing to take it down checks, in its own statement.
 */
export function stillDeployed(
  t: StillDeployedTables,
  within: DeployedWithin,
  now = Date.now(),
): SQL {
  return sql`exists (select 1 ${rows(aliases(t), within, now)})`
}

/** How many workflows in `within` are still deployed: what a refusal says. */
export function stillDeployedCount(
  t: StillDeployedTables,
  within: DeployedWithin,
  now = Date.now(),
): SQL<number> {
  const a = aliases(t)
  // Nested, so the column keeps its alias where this is a field of a select with no joins.
  const workflow = sql`${a.d.workflowId}`
  return sql<number>`(select count(distinct ${workflow}) ${rows(a, within, now)})`.mapWith(Number)
}

/** The names of the first `limit` workflows in `within` that are still deployed, by name: what a refusal names. */
export function stillDeployedNames(
  t: StillDeployedTables,
  within: DeployedWithin,
  dialect: Dialect,
  limit: number,
  now = Date.now(),
): SQL<unknown> {
  const a = aliases(t)
  // Nested, so the column keeps its alias, as in the count.
  const name = sql`${a.w.name}`
  const named = sql.raw('sdn.name')
  return sql`(select ${jsonArrayOfValues(dialect, named, named)} from (select distinct ${name} as name ${rows(a, within, now)} order by name limit ${limit}) sdn)`
}
