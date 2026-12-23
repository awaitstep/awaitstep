import { sql, type SQL } from 'drizzle-orm'
import { IN_FLIGHT_DEPLOYMENT_STATUSES, STALE_DEPLOY_MS } from '../deployment-status.js'
import { aliasedFrom, type Dialect } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

const NOT_AN_ATTEMPT = sql.raw(
  [...IN_FLIGHT_DEPLOYMENT_STATUSES, 'cancelled'].map((status) => `'${status}'`).join(', '),
)

const IN_FLIGHT = sql.raw(IN_FLIGHT_DEPLOYMENT_STATUSES.map((status) => `'${status}'`).join(', '))

/**
 * `d` is a deploy on its way out: still running, and started recently enough
 * that a server is running it. A row left running by a server that stopped is
 * the interrupted failure it reads as everywhere else.
 */
export function onItsWay(d: AnyTable): SQL {
  const cutoff = new Date(Date.now() - STALE_DEPLOY_MS).toISOString()
  return sql`(${d.status} in (${IN_FLIGHT}) and ${d.startedAt} is not null and ${d.startedAt} >= ${cutoff})`
}

/**
 * `d` keeps its version as it is: the version went out with it (live, or
 * since taken down) or is on its way out. A save after that starts the next
 * version, so the version a deployment names holds what it shipped.
 */
export function keepsItsVersion(d: AnyTable): SQL {
  return sql`(${d.status} in ('success', 'taken_down') or ${onItsWay(d)})`
}

/**
 * `d` is a deploy that went somewhere: it settled, and not as cancelled. A
 * running deploy, or one cancelled before the upload, says nothing about the
 * workflow's state, so "its newest deploy" skips them.
 */
export function settledAttempt(d: AnyTable): SQL {
  return sql`${d.status} not in (${NOT_AN_ATTEMPT})`
}

/**
 * `d` is what its account runs: a successful deploy with no newer successful
 * one of the same workflow on the same account. `newer` is an alias of the
 * deployments table, distinct from `d`'s. A row whose account was deleted is
 * live nowhere.
 */
export function liveOnItsAccount(d: AnyTable, newer: AnyTable): SQL {
  return sql`${d.status} = 'success' and ${d.connectionId} is not null and not exists (select 1 from ${aliasedFrom(newer)} where ${newer.workflowId} = ${d.workflowId} and ${newer.connectionId} = ${d.connectionId} and ${newer.status} = 'success' and (${newer.createdAt} > ${d.createdAt} or (${newer.createdAt} = ${d.createdAt} and ${newer.id} > ${d.id})))`
}

/**
 * The version `v` has a Trigger node with HTTP off: nothing answers a request to it. A Trigger node is
 * told as a call tells it, by its `inputs` list: a `trigger` of an older shape is not one, and that
 * version is called as one with none. Null, not false, where the version is gone, or its graph is one
 * SQLite's JSON functions refuse (nested past their limit): they would fail the statement otherwise.
 */
export function triggerHttpOff(dialect: Dialect, v: AnyTable): SQL {
  return dialect === 'pg'
    ? sql`(json_typeof((${v.ir})::json->'trigger'->'inputs') = 'array' and json_typeof((${v.ir})::json->'trigger'->'http') is distinct from 'object')`
    : sql`(case when json_valid(${v.ir}) then json_type(${v.ir}, '$.trigger.inputs') = 'array' and json_type(${v.ir}, '$.trigger.http') is not 'object' end)`
}
