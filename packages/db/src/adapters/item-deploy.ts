import { aliasedTable, and, eq, sql, type SQL } from 'drizzle-orm'
import type {
  ItemDeployAccountRow,
  ItemDeployRow,
  ItemEnvVarsRow,
  ItemRunTargetRow,
} from '../item-page-types.js'
import { deployedToAccountOf } from './live-lock.js'
import { FROM_LIVE, ItemReads, LIVE, NEWEST_LIVE, type ItemPageTables } from './item-reads.js'
import {
  aliasedFrom,
  fieldOf,
  isoText,
  jsonArrayOf,
  jsonObjectOf,
  readJsonArray,
  readJsonObject,
  type Dialect,
} from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/**
 * One of the connections to an account: the one its live deploy went out through, whose Worker reports the
 * runs started there, or while the project can't use that one any of the others.
 */
const ONCE_AN_ACCOUNT = sql`(${LIVE.own} = 1 or not exists (select 1 from item_live went where went.id = ${LIVE.id} and went.own = 1 and went.offered = 1))`

export interface ItemDeployTables extends ItemPageTables {
  workspaceConnections: AnyTable
  deploymentConfigs: AnyTable
}

/**
 * What an item's Deploy page, its editor's dialogs and the breadcrumb read:
 * one statement each, with only the columns that section draws. The caller
 * has checked who may open the workflow.
 */
export class ItemDeployAdapter extends ItemReads {
  constructor(
    db: AnyTable,
    private deployTables: ItemDeployTables,
    dialect: Dialect,
  ) {
    super(db, deployTables, dialect)
  }

  async deploy(workflowId: string, versionId: string | null): Promise<ItemDeployRow | null> {
    const { wf } = this.item()
    const v = aliasedTable(this.t.workflowVersions, 'idpv')
    const goingOut = versionId === null ? sql`${wf.currentVersionId}` : sql`${versionId}`
    const latest = sql`(${v.id} = ${wf.currentVersionId})`
    const version = jsonObjectOf(this.dialect, {
      id: v.id,
      number: v.version,
      latest: this.flag(latest),
      // Locked: the API refuses to deploy it, named or not.
      locked: this.flag(sql`${v.locked} = 1`),
      // The latest save, live on no account: never sent anywhere.
      draft: this.flag(
        sql`${latest} and not exists (select 1 ${FROM_LIVE} where ${LIVE.versionId} = ${v.id})`,
      ),
    })
    const live = jsonArrayOf(
      this.dialect,
      {
        accountId: LIVE.accountId,
        version: LIVE.version,
        // A locked version is live on its account (through any connection to it): Deploy is refused there.
        locked: this.flag(sql`${LIVE.held} = 1`),
        deployedAt: isoText(this.dialect, LIVE.createdAt),
      },
      NEWEST_LIVE,
    )
    const rows = await this.db
      .with(this.live(workflowId))
      .select({
        name: wf.name,
        kind: wf.kind,
        version: fieldOf(
          sql`(select ${version} from ${aliasedFrom(v)} where ${v.id} = ${goingOut} and ${v.workflowId} = ${workflowId})`,
        ),
        live: sql`(select ${live} ${FROM_LIVE})`,
      })
      .from(wf)
      .where(eq(wf.id, workflowId))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      name: row.name,
      kind: row.kind,
      version: readJsonObject<ItemDeployRow['version']>(row.version),
      live: readJsonArray<ItemDeployRow['live'][number]>(row.live),
    }
  }

  async runTargets(workflowId: string, dropped = false): Promise<ItemRunTargetRow[]> {
    const { wf } = this.item()
    const list = jsonArrayOf(
      this.dialect,
      {
        accountId: LIVE.accountId,
        account: LIVE.account,
        version: LIVE.version,
        serviceUrl: LIVE.serviceUrl,
        provider: LIVE.provider,
      },
      NEWEST_LIVE,
    )
    const rows = await this.db
      .with(this.live(workflowId))
      .select({
        targets: sql`(select ${list} ${FROM_LIVE}${dropped ? sql`` : sql` where ${LIVE.offered} = 1 and ${ONCE_AN_ACCOUNT}`})`,
      })
      .from(wf)
      .where(eq(wf.id, workflowId))
      .limit(1)
    return readJsonArray<ItemRunTargetRow>(rows[0]?.targets)
  }

  async deployAccount(
    workflowId: string,
    pick: { asked: string | null } | { any: true },
  ): Promise<ItemDeployAccountRow | null> {
    const { wf, p } = this.item()
    const pc = aliasedTable(this.t.projectConnections, 'idpc')
    const c = aliasedTable(this.t.connections, 'idac')
    const dc = aliasedTable(this.deployTables.deploymentConfigs, 'iddc')
    const d = aliasedTable(this.t.deployments, 'idad')
    const own = this.chosen(c, wf, p)
    const liveAt = sql`(select max(${d.createdAt}) from ${aliasedFrom(d)} where ${d.workflowId} = ${wf.id} and ${d.connectionId} = ${c.id} and ${d.status} = 'success')`
    // The account named outright: an outer column in a select list renders unqualified.
    const account = sql`${sql.identifier('idac')}.${sql.identifier(this.t.connections.id.name)}`
    const ld = aliasedTable(this.t.deployments, 'idld')
    // What the deploy live there went out with: the account's newest successful deploy.
    const liveConfig = sql<
      string | null
    >`(select ${ld.configSnapshot} from ${aliasedFrom(ld)} where ${ld.workflowId} = ${workflowId} and ${deployedToAccountOf(this.t.connections, ld.connectionId, account)} and ${ld.status} = 'success' order by ${ld.createdAt} desc, ${ld.id} desc limit 1)`
    const anyAccount = 'any' in pick
    const asked = anyAccount ? null : pick.asked
    const isAsked = asked === null ? sql`1 = 0` : sql`${c.id} = ${asked}`
    const rows = await this.db
      .select({
        accountId: c.id,
        account: c.name,
        provider: c.provider,
        config: dc.config,
        legacy: wf.deployConfig,
        liveConfig,
      })
      .from(wf)
      .innerJoin(p, eq(p.id, wf.projectId))
      .innerJoin(pc, eq(pc.projectId, p.id))
      .innerJoin(c, and(eq(c.id, pc.connectionId), this.offered(c, p)))
      .leftJoin(dc, and(eq(dc.workflowId, wf.id), eq(dc.connectionId, c.id)))
      .where(and(eq(wf.id, workflowId), anyAccount ? undefined : sql`(${isAsked} or ${own})`))
      .orderBy(
        sql`case when ${isAsked} then 0 when ${own} then 1 else 2 end`,
        ...(anyAccount ? [sql`case when ${liveAt} is null then 1 else 0 end`] : []),
        ...(anyAccount ? [sql`${liveAt} desc`] : []),
        c.name,
        c.id,
      )
      .limit(1)
    return rows[0] ?? null
  }

  async envVars(workflowId: string): Promise<ItemEnvVarsRow | null> {
    const { wf } = this.item()
    const v = aliasedTable(this.t.workflowVersions, 'idev')
    const none = sql`(${wf.envVars} is null or ${wf.envVars} in ('', '[]'))`
    const rows = await this.db
      .select({
        envVars: wf.envVars,
        // Read only while nothing is stored: the graph is where an import names its variables.
        ir: fieldOf(
          sql<
            string | null
          >`case when ${none} then (select ${v.ir} from ${aliasedFrom(v)} where ${v.workflowId} = ${workflowId} order by ${v.version} desc limit 1) end`,
        ),
      })
      .from(wf)
      .where(eq(wf.id, workflowId))
      .limit(1)
    return rows[0] ?? null
  }

  /** Whether `c` is the workspace's own account, else the project's default. */
  private chosen(c: AnyTable, wf: AnyTable, p: AnyTable): SQL {
    const wc = aliasedTable(this.deployTables.workspaceConnections, 'idwc')
    const oc = aliasedTable(this.t.connections, 'idoc')
    const dpc = aliasedTable(this.t.projectConnections, 'iddp')
    const override = sql`(select ${wc.connectionId} from ${aliasedFrom(wc)} inner join ${aliasedFrom(oc)} on ${oc.id} = ${wc.connectionId} where ${wc.workspaceId} = ${wf.workspaceId} and ${this.offered(oc, p)})`
    const fallback = sql`(select ${dpc.connectionId} from ${aliasedFrom(dpc)} where ${dpc.projectId} = ${p.id} and ${dpc.isDefault} = ${this.dialect === 'pg' ? sql`true` : sql`1`})`
    return sql`(${c.id} = coalesce(${override}, ${fallback}))`
  }
}
