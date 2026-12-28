import { aliasedTable, sql, type SQL } from 'drizzle-orm'
import { lockedLiveIn, sameNamedAccount } from './live-lock.js'
import { isProjectsAccount } from './connection-reach.js'
import { aliasedFrom, jsonBool, type Dialect } from './json-array.js'
import type { SummaryTables } from './summaries.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export interface ItemPageTables extends SummaryTables {
  connectionProjects: AnyTable
  projectConnections: AnyTable
  workflowCalls: AnyTable
}

// The columns of the statement's `live` rows (`ItemPageAdapter.live`).
export const LIVE = {
  id: sql.raw('item_live.id'),
  accountId: sql.raw('item_live.account_id'),
  account: sql.raw('item_live.account'),
  provider: sql.raw('item_live.provider'),
  serviceUrl: sql.raw('item_live.service_url'),
  versionId: sql.raw('item_live.version_id'),
  version: sql.raw('item_live.version'),
  locked: sql.raw('item_live.locked'),
  held: sql.raw('item_live.held'),
  own: sql.raw('item_live.own'),
  createdAt: sql.raw('item_live.created_at'),
  createdBy: sql.raw('item_live.created_by'),
  offered: sql.raw('item_live.offered'),
}
export const FROM_LIVE = sql.raw('from item_live')
/** Newest first; of one deploy's connections, the one it went out through. */
export const NEWEST_LIVE = sql`${LIVE.createdAt} desc, ${LIVE.own} desc, ${LIVE.accountId}`
/** What the reads of one item share: the item itself, and what is live of it on each account. */
export abstract class ItemReads {
  constructor(
    protected db: AnyTable,
    protected t: ItemPageTables,
    protected dialect: Dialect,
  ) {}

  protected item() {
    return {
      wf: aliasedTable(this.t.workflows, 'ipw'),
      p: aliasedTable(this.t.projects, 'ipp'),
    }
  }

  /**
   * What is live on each of the item's accounts: the newest successful deploy
   * there, whichever connection to that provider account it went out through
   * (`own`: through this one), as they all reach the one Worker. `locked`: its own version is locked; `held`: a locked
   * version is live on its provider account, through it or another connection
   * to that account, so Deploy and Take down are refused there (the API's rule). Worked out once a statement, whatever it is asked of
   * afterwards, so it costs one pass over the deploys however many rows read it.
   */
  protected live(workflowId: string) {
    const all = aliasedTable(this.t.deployments, 'ila')
    const d = aliasedTable(this.t.deployments, 'ild')
    const c = aliasedTable(this.t.connections, 'ilc')
    const v = aliasedTable(this.t.workflowVersions, 'ilv')
    const { wf, p } = this.item()
    const named = aliasedTable(this.t.connections, 'iln')
    const sibling = aliasedTable(this.t.connections, 'ils')
    const ranked = sql`select ${all.id} as id, ${all.connectionId} as connection_id, ${all.createdAt} as created_at, row_number() over (partition by ${all.connectionId} order by ${all.createdAt} desc, ${all.id} desc) as rn from ${aliasedFrom(all)} where ${all.workflowId} = ${workflowId} and ${all.status} = 'success' and ${all.connectionId} is not null`
    const onAccount = sql`select r.connection_id as connection_id, o.id as id, row_number() over (partition by r.connection_id order by o.created_at desc, o.id desc) as rn from ranked r inner join ${aliasedFrom(named)} on ${named.id} = r.connection_id inner join ranked o on o.rn = 1 inner join ${aliasedFrom(sibling)} on ${sibling.id} = o.connection_id and (${sibling.id} = ${named.id} or ${sameNamedAccount('ils', 'iln')}) where r.rn = 1`
    return this.db
      .$with('item_live', {})
      .as(
        sql`with ranked as (${ranked}) select ${d.id} as id, ${c.id} as account_id, case when ${d.connectionId} = ${c.id} then 1 else 0 end as own, ${c.name} as account, ${c.provider} as provider, ${d.serviceUrl} as service_url, ${d.versionId} as version_id, ${versionOf(d, v)} as version, coalesce(${v.locked}, 0) as locked, case when ${lockedLiveIn(this.t, { workflowId, connectionId: sql.raw('ilc.id') })} then 1 else 0 end as held, ${d.createdAt} as created_at, ${d.createdBy} as created_by, case when ${this.offered(c, p)} then 1 else 0 end as offered from (${onAccount}) x inner join ${aliasedFrom(d)} on ${d.id} = x.id inner join ${aliasedFrom(wf)} on ${wf.id} = ${d.workflowId} inner join ${aliasedFrom(p)} on ${p.id} = ${wf.projectId} inner join ${aliasedFrom(c)} on ${c.id} = x.connection_id and ${c.organizationId} = ${p.organizationId} left join ${aliasedFrom(v)} on ${v.id} = ${d.versionId} where x.rn = 1`,
      )
  }

  /** The project can still deploy to the account: Deploy offers it. */
  protected offered(c: AnyTable, p: AnyTable): SQL {
    return sql`(${c.organizationId} = ${p.organizationId} and ${isProjectsAccount(this.dialect, this.t, c, p.id)})`
  }

  /** A condition as a JSON boolean; one over a row that isn't there is false. */
  protected flag(condition: SQL): SQL {
    return this.dialect === 'pg'
      ? sql`coalesce((${condition}), false)`
      : jsonBool(this.dialect, condition)
  }
}

/** A deploy's version number, which outlives the version. */
export function versionOf(d: AnyTable, v: AnyTable): SQL {
  return sql`coalesce(${v.version}, ${d.versionNumber})`
}

/** A driver's boolean: pg's own, sqlite's 0/1. */
export function truthy(value: unknown): boolean {
  return value === true || value === 1
}
