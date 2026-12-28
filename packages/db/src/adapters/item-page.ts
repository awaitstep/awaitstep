import { aliasedTable, and, desc, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm'
import type {
  ItemDeploymentDetailRow,
  ItemDeploymentFields,
  ItemDeploymentsPage,
  ItemHeadRow,
  ItemLiveAccountRow,
  ItemLiveDeploymentFields,
  ItemLockedLiveRow,
  ItemOverviewRow,
  ItemRemovalRow,
  ItemRunFields,
  ItemRunListFields,
  ItemRunsPage,
  ItemVersionFields,
  WorkflowCallers,
} from '../item-page-types.js'
import {
  clampLimit,
  decodeCursor,
  paginateResults,
  type PaginatedResult,
  type PaginationParams,
} from '../pagination.js'
import type { RunsByWorkflowFilter, WorkflowLibraryUpdate } from '../types.js'
import { staleView } from './deployments.js'
import {
  aliasedFrom,
  fieldOf,
  idList,
  isoText,
  jsonArrayOf,
  jsonObjectOf,
  readJsonArray,
  readJsonObject,
  type Dialect,
} from './json-array.js'
import { FAILED_RUN_STATUSES, OverviewFields } from './overview-fields.js'
import {
  FROM_LIVE,
  ItemReads,
  LIVE,
  NEWEST_LIVE,
  truthy,
  versionOf,
  type ItemPageTables,
} from './item-reads.js'
import { stillDeployed } from './still-deployed.js'
import { triggerHttpOff } from './live-deployment.js'
import { libraryUpdatesOf, tookPercentile } from './workflow-fields.js'
import {
  callersOf,
  readCallers,
  type CallerNameable,
  type CallerOptions,
} from './workflow-calls.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

const FAILED_LIST = sql.raw(FAILED_RUN_STATUSES.map((s) => `'${s}'`).join(', '))
const DAY_MS = 24 * 60 * 60 * 1000
const RECENT_RUNS = 6

const LIVE_LOCKED = sql`(${LIVE.locked} = 1)`
/** A locked version is live on the account, through this connection or another to it: refused there. */
const LIVE_HELD = sql`(${LIVE.held} = 1)`
/** Live on an account the project still uses: elsewhere it can only be taken down. */
const FROM_USABLE = sql`${FROM_LIVE} where ${LIVE.offered} = 1`
/** How many accounts a deploy can still go out to: none holds a locked version live. */
const UNLOCKED = sql<number>`(select count(*) ${FROM_LIVE} where not ${LIVE_HELD})`

/**
 * A workflow's or function's own page: one statement per section, each
 * naming only the columns that section draws. The caller has checked who
 * may open the workflow; an account is named only while it is in the
 * workflow's own organization.
 */
export class ItemPageAdapter extends ItemReads {
  private fields: OverviewFields

  constructor(db: AnyTable, t: ItemPageTables, dialect: Dialect) {
    super(db, t, dialect)
    this.fields = new OverviewFields(t, dialect)
  }

  /** The head and tabs: its name and state, and the two counts. */
  async head(workflowId: string): Promise<ItemHeadRow | null> {
    const { wf, p } = this.item()
    const newest = jsonObjectOf(this.dialect, {
      versionId: LIVE.versionId,
      version: LIVE.version,
      locked: this.flag(LIVE_LOCKED),
    })
    const rows = await this.db
      .with(this.live(workflowId))
      .select({
        id: wf.id,
        name: wf.name,
        description: wf.description,
        kind: wf.kind,
        workspaceId: wf.workspaceId,
        currentVersionId: wf.currentVersionId,
        runCount: this.countOf(this.t.workflowRuns, wf),
        deployCount: this.countOf(this.t.deployments, wf),
        live: sql`(select ${newest} ${FROM_LIVE} order by ${NEWEST_LIVE} limit 1)`,
        unlocked: UNLOCKED.mapWith(Number),
        usable: sql<number>`(select count(*) ${FROM_USABLE})`.mapWith(Number),
        // A function's only: a workflow is started without its URL, so its head never asks.
        answering:
          sql<number>`case when ${wf.kind} = 'script' then ${this.answering()} end`.mapWith(Number),
        reachable:
          sql<number>`case when ${wf.kind} = 'script' then (select count(*) ${FROM_USABLE} and ${LIVE.serviceUrl} is not null) end`.mapWith(
            Number,
          ),
        stamp: this.headStamp(wf),
      })
      .from(wf)
      .innerJoin(p, eq(p.id, wf.projectId))
      .where(eq(wf.id, workflowId))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    const { unlocked, usable, answering, reachable, live: found, ...head } = row
    const live = readJsonObject<ItemHeadRow['live']>(found)
    return {
      ...head,
      live,
      deployBlocked: live !== null && unlocked === 0,
      dropped: live !== null && usable === 0,
      // A function is called at its URL: an account with no workers.dev address and no route has none.
      ...(head.kind === 'script' && {
        httpOff: usable > 0 && answering === 0,
        noUrl: usable > 0 && reachable === 0,
      }),
    }
  }

  /**
   * How many accounts the project uses run a version that answers a request: one with no Trigger node, or one whose
   * Trigger node has HTTP on. A version that is gone counts, as a call to it is still tried.
   */
  private answering(): SQL<number> {
    const v = aliasedTable(this.t.workflowVersions, 'ihv')
    const off = triggerHttpOff(this.dialect, v)
    return sql<number>`(select count(*) ${FROM_LIVE} left join ${aliasedFrom(v)} on ${v.id} = ${LIVE.versionId} where ${LIVE.offered} = 1 and (${off}) is not true)`
  }

  /** The Overview's band and Recent runs. */
  async overview(workflowId: string, now: Date): Promise<ItemOverviewRow | null> {
    const { wf, p } = this.item()
    const ver = aliasedTable(this.t.workflowVersions, 'iov')
    const r = aliasedTable(this.t.workflowRuns, 'ior')
    const since = new Date(now.getTime() - DAY_MS).toISOString()
    const live = jsonArrayOf(
      this.dialect,
      {
        accountId: LIVE.accountId,
        account: LIVE.account,
        version: LIVE.version,
        versionId: LIVE.versionId,
        at: isoText(this.dialect, LIVE.createdAt),
        redeployable: this.flag(sql`${LIVE.offered} = 1 and not ${LIVE_LOCKED}`),
      },
      NEWEST_LIVE,
    )
    const target = jsonObjectOf(this.dialect, {
      serviceUrl: LIVE.serviceUrl,
      provider: LIVE.provider,
    })
    const latest = jsonObjectOf(this.dialect, {
      version: ver.version,
      at: isoText(this.dialect, ver.createdAt),
    })
    const recent = this.runFields(r)
    const inDay = sql`from ${aliasedFrom(r)} where ${r.workflowId} = ${wf.id} and ${r.createdAt} >= ${since}`
    const rows = await this.db
      .with(this.live(workflowId))
      .select({
        live: sql`(select ${live} ${FROM_LIVE})`,
        callTarget: sql`(select ${target} ${FROM_USABLE} and ${wf.kind} = 'script' order by ${NEWEST_LIVE} limit 1)`,
        dropped: sql<unknown>`(exists (select 1 ${FROM_LIVE}) and not exists (select 1 ${FROM_USABLE}))`,
        latest: sql`(select ${latest} from ${aliasedFrom(ver)} where ${ver.workflowId} = ${wf.id} order by ${ver.version} desc, ${ver.id} desc limit 1)`,
        dayAll: sql<number>`(select count(*) ${inDay})`.mapWith(Number),
        dayFailed:
          sql<number>`(select count(*) ${inDay} and ${r.status} in (${FAILED_LIST}))`.mapWith(
            Number,
          ),
        byHour: this.fields.runsByHourOfWorkflow(workflowId, now),
        p50Ms: tookPercentile(this.dialect, this.t, wf, since, 50),
        p95Ms: tookPercentile(this.dialect, this.t, wf, since, 95),
        libraryUpdates: libraryUpdatesOf(this.dialect, this.t, wf, p, isLive),
        recent: this.runsOf(recent, r, sql`${r.workflowId} = ${wf.id}`, RECENT_RUNS),
        ranEver: sql<unknown>`(exists (select 1 from ${aliasedFrom(r)} where ${r.workflowId} = ${wf.id}))`,
        headStamp: this.headStamp(wf),
      })
      .from(wf)
      .innerJoin(p, eq(p.id, wf.projectId))
      .where(eq(wf.id, workflowId))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      live: readJsonArray<ItemOverviewRow['live'][number]>(row.live),
      callTarget: readJsonObject<ItemOverviewRow['callTarget']>(row.callTarget),
      dropped: truthy(row.dropped),
      latest: readJsonObject<ItemOverviewRow['latest']>(row.latest),
      runs24h: { all: row.dayAll, failed: row.dayFailed, byHour: readJsonArray(row.byHour) },
      took: { p50Ms: msOrNull(row.p50Ms), p95Ms: msOrNull(row.p95Ms) },
      libraryUpdates: readJsonArray<WorkflowLibraryUpdate>(row.libraryUpdates),
      recent: readJsonArray<ItemRunFields>(row.recent),
      ranEver: truthy(row.ranEver),
      headStamp: row.headStamp,
    }
  }

  /** The Versions card, newest first. */
  async versions(
    workflowId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<ItemVersionFields>> {
    const limit = clampLimit(pagination?.limit)
    const ver = aliasedTable(this.t.workflowVersions, 'ivv')
    const u = aliasedTable(this.t.user, 'ivu')
    const rows = (await this.db
      .with(this.live(workflowId))
      .select({
        id: ver.id,
        version: ver.version,
        locked: sql<unknown>`(${ver.locked} = 1)`,
        live: sql<unknown>`(exists (select 1 ${FROM_LIVE} where ${LIVE.versionId} = ${ver.id}))`,
        deployBlocked: sql<unknown>`(exists (select 1 ${FROM_LIVE}) and ${UNLOCKED} = 0)`,
        createdAt: ver.createdAt,
        createdByName: u.name,
      })
      .from(ver)
      .leftJoin(u, eq(u.id, ver.createdBy))
      .where(and(eq(ver.workflowId, workflowId), afterCursor(ver, pagination?.cursor)))
      .orderBy(desc(ver.createdAt), desc(ver.id))
      .limit(limit + 1)) as (Omit<ItemVersionFields, 'locked' | 'live' | 'deployBlocked'> & {
      locked: unknown
      live: unknown
      deployBlocked: unknown
    })[]
    const page = paginateResults(rows, limit, (row) => row.createdAt)
    return {
      ...page,
      data: page.data.map((row) => ({
        ...row,
        locked: truthy(row.locked),
        live: truthy(row.live),
        deployBlocked: truthy(row.deployBlocked),
      })),
    }
  }

  /** The Runs tab's list; the whole list's first page also counts it. */
  async runs(
    workflowId: string,
    now: Date,
    pagination?: PaginationParams,
    filter?: RunsByWorkflowFilter,
  ): Promise<ItemRunsPage> {
    const limit = clampLimit(pagination?.limit)
    const { wf, p } = this.item()
    const r = aliasedTable(this.t.workflowRuns, 'irr')
    const v = aliasedTable(this.t.workflowVersions, 'irv')
    const counted = !pagination?.cursor && !filter?.failed
    const since = new Date(now.getTime() - DAY_MS).toISOString()
    const where = and(
      sql`${r.workflowId} = ${wf.id}`,
      filter?.failed ? sql`${r.status} in (${FAILED_LIST})` : undefined,
      afterCursor(r, pagination?.cursor),
    )!
    const list = this.runsOf(
      { ...this.runFields(r), version: sql`coalesce(${r.versionNumber}, ${v.version})` },
      r,
      where,
      limit + 1,
      sql`left join ${aliasedFrom(v)} on ${v.id} = ${r.versionId}`,
    )
    const inDay = sql`from ${aliasedFrom(r)} where ${r.workflowId} = ${wf.id} and ${r.createdAt} >= ${since}`
    const rows = await this.db
      .with(this.live(workflowId))
      .select({
        rows: list,
        ...(counted && {
          headStamp: this.headStamp(wf),
          dayAll: sql<number>`(select count(*) ${inDay})`.mapWith(Number),
          dayFailed:
            sql<number>`(select count(*) ${inDay} and ${r.status} in (${FAILED_LIST}))`.mapWith(
              Number,
            ),
        }),
      })
      .from(wf)
      .innerJoin(p, eq(p.id, wf.projectId))
      .where(eq(wf.id, workflowId))
      .limit(1)
    const row = rows[0]
    const page = paginateResults(
      readJsonArray<ItemRunListFields>(row?.rows),
      limit,
      (run) => run.createdAt,
    )
    if (!counted || !row) return page
    return {
      ...page,
      first: { day: { all: row.dayAll, failed: row.dayFailed }, headStamp: row.headStamp },
    }
  }

  /** Where the named runs stand; only this workflow's. */
  async runStatuses(
    workflowId: string,
    runIds: string[],
  ): Promise<{ id: string; status: string }[]> {
    const r = this.t.workflowRuns
    return this.db
      .select({ id: r.id, status: r.status })
      .from(r)
      .where(and(eq(r.workflowId, workflowId), inArray(r.id, idList(this.dialect, runIds))))
  }

  /** The Deployments tab: its history, and on the first page what is live. */
  async deployments(
    workflowId: string,
    pagination?: PaginationParams,
  ): Promise<ItemDeploymentsPage> {
    const limit = clampLimit(pagination?.limit)
    const { wf, p } = this.item()
    const d = aliasedTable(this.t.deployments, 'idd')
    const c = aliasedTable(this.t.connections, 'idc')
    const v = aliasedTable(this.t.workflowVersions, 'idv')
    const u = aliasedTable(this.t.user, 'idu')
    const lu = aliasedTable(this.t.user, 'idlu')
    const where = and(sql`${d.workflowId} = ${wf.id}`, afterCursor(d, pagination?.cursor))
    const inner = sql`select ${d.id} as id, ${staleView(d).status} as status, ${d.versionId} as version_id, ${versionOf(d, v)} as version, ${d.connectionId} as connection_id, ${c.name} as account, ${isoText(this.dialect, d.createdAt)} as at, ${u.name} as by_name, ${this.flag(isLive(d))} as live, ${this.flag(this.offered(c, p))} as offered, ${this.flag(lockedIs(v))} as locked, ${this.flag(sql`exists (select 1 ${FROM_LIVE} where ${LIVE.accountId} = ${d.connectionId} and ${LIVE_HELD})`)} as account_locked from ${aliasedFrom(d)} left join ${aliasedFrom(c)} on ${c.id} = ${d.connectionId} and ${c.organizationId} = ${p.organizationId} left join ${aliasedFrom(v)} on ${v.id} = ${d.versionId} left join ${aliasedFrom(u)} on ${u.id} = ${d.createdBy} where ${where} order by ${d.createdAt} desc, ${d.id} desc limit ${limit + 1}`
    // sqlite forgets a nested value is JSON on its way out of a subquery.
    const bool = (column: SQL) => (this.dialect === 'pg' ? column : sql`json(${column})`)
    const list = jsonArrayOf(
      this.dialect,
      {
        id: sql`x.id`,
        status: sql`x.status`,
        versionId: sql`x.version_id`,
        version: sql`x.version`,
        connectionId: sql`x.connection_id`,
        account: sql`x.account`,
        createdAt: sql`x.at`,
        createdByName: sql`x.by_name`,
        live: bool(sql`x.live`),
        offered: bool(sql`x.offered`),
        locked: bool(sql`x.locked`),
        accountLocked: bool(sql`x.account_locked`),
      },
      sql`x.at desc, x.id desc`,
    )
    const live = jsonArrayOf(
      this.dialect,
      {
        accountId: LIVE.accountId,
        account: LIVE.account,
        version: LIVE.version,
        deployedAt: isoText(this.dialect, LIVE.createdAt),
        deployedByName: sql`(select ${lu.name} from ${aliasedFrom(lu)} where ${lu.id} = ${LIVE.createdBy})`,
        dropped: this.flag(sql`${LIVE.offered} = 0`),
      },
      NEWEST_LIVE,
    )
    const first = !pagination?.cursor
    const rows = await this.db
      .with(this.live(workflowId))
      .select({
        rows: sql`(select ${list} from (${inner}) x)`,
        ...(first && {
          live: sql`(select ${live} ${FROM_LIVE})`,
          headStamp: this.headStamp(wf),
        }),
      })
      .from(wf)
      .innerJoin(p, eq(p.id, wf.projectId))
      .where(eq(wf.id, workflowId))
      .limit(1)
    const row = rows[0]
    const page = paginateResults(
      readJsonArray<ItemDeploymentFields>(row?.rows),
      limit,
      (deployment) => deployment.createdAt,
    )
    if (!first || !row) return page
    return {
      ...page,
      first: { live: readJsonArray<ItemLiveDeploymentFields>(row.live), headStamp: row.headStamp },
    }
  }

  /** What a history row's drawer adds. */
  async deployment(
    workflowId: string,
    deploymentId: string,
  ): Promise<ItemDeploymentDetailRow | null> {
    const d = aliasedTable(this.t.deployments, 'iod')
    const u = aliasedTable(this.t.user, 'iou')
    const rows = await this.db
      .select({
        serviceName: d.serviceName,
        error: staleView(d).error,
        startedAt: d.startedAt,
        cancelledByName: u.name,
      })
      .from(d)
      .leftJoin(u, eq(u.id, d.cancelledBy))
      .where(and(eq(d.id, deploymentId), eq(d.workflowId, workflowId)))
      .limit(1)
    return rows[0] ?? null
  }

  /** Take down's choices: what is live on each account, newest first, and its lock. */
  async liveAccounts(workflowId: string): Promise<ItemLiveAccountRow[]> {
    const list = jsonArrayOf(
      this.dialect,
      {
        accountId: LIVE.accountId,
        account: LIVE.account,
        versionId: LIVE.versionId,
        version: LIVE.version,
        deployedAt: isoText(this.dialect, LIVE.createdAt),
        // Take down is refused there.
        locked: this.flag(LIVE_HELD),
      },
      NEWEST_LIVE,
    )
    const wf = this.item().wf
    const rows = await this.db
      .with(this.live(workflowId))
      .select({ live: sql`(select ${list} ${FROM_LIVE})` })
      .from(wf)
      .where(eq(wf.id, workflowId))
      .limit(1)
    return readJsonArray<ItemLiveAccountRow>(rows[0]?.live)
  }

  /** What Delete takes with it, the accounts whose live version is locked: each one refuses it, and who calls it. */
  async removal(workflowId: string, nameable: CallerNameable): Promise<ItemRemovalRow | null> {
    const { wf, p } = this.item()
    const lockedLive = jsonArrayOf(
      this.dialect,
      {
        accountId: LIVE.accountId,
        account: LIVE.account,
        versionId: LIVE.versionId,
        version: LIVE.version,
      },
      NEWEST_LIVE,
    )
    const calledBy = callersOf(this.t, this.dialect, wf, { nameable })
    const rows = await this.db
      .with(this.live(workflowId))
      .select({
        versions: this.countOf(this.t.workflowVersions, wf),
        runs: this.countOf(this.t.workflowRuns, wf),
        // The rows whose own version is the locked one holding the account: the versions to unlock,
        // each once, on the connection it went out through.
        lockedLive: sql`(select ${lockedLive} ${FROM_LIVE} where ${LIVE_LOCKED} and ${LIVE_HELD} and ${LIVE.own} = 1)`,
        deployed: stillDeployed(this.t, { workflowId }),
        calledByCount: fieldOf(calledBy.count),
        calledByFirst: fieldOf(calledBy.first),
      })
      .from(wf)
      .innerJoin(p, eq(p.id, wf.projectId))
      .where(eq(wf.id, workflowId))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    const { calledByCount, calledByFirst, ...removal } = row
    return {
      ...removal,
      lockedLive: readJsonArray<ItemLockedLiveRow>(removal.lockedLive),
      deployed: truthy(removal.deployed),
      calledBy: {
        count: Number(calledByCount),
        first: readJsonArray<string>(calledByFirst),
      },
    }
  }

  /** Who calls it: every workspace's callers, or only other workspaces' — what unsharing breaks. */
  callers(workflowId: string, options: CallerOptions): Promise<WorkflowCallers> {
    return readCallers(this.db, this.t, this.dialect, workflowId, options)
  }

  /**
   * What the head shows, as one opaque text: the same wherever it is read, and
   * different once the head would be. The row's own columns (name, description,
   * current version) move its `updatedAt`. Beside `live`.
   */
  private headStamp(wf: AnyTable): SQL<string> {
    const text = (value: SQL | AnyTable) => sql`coalesce(cast(${value} as text), '')`
    const newest = sql`(select ${text(LIVE.id)} || ':' || ${text(LIVE.versionId)} || ':' || ${text(LIVE.locked)} ${FROM_LIVE} order by ${NEWEST_LIVE} limit 1)`
    const usable = sql`(select count(*) || ':' || ${text(sql`min(${LIVE.id})`)} || ':' || ${text(sql`max(${LIVE.id})`)} ${FROM_USABLE})`
    const parts = [
      isoText(this.dialect, wf.updatedAt),
      wf.workspaceId,
      wf.currentVersionId,
      this.countOf(this.t.workflowRuns, wf),
      this.countOf(this.t.deployments, wf),
      newest,
      UNLOCKED,
      usable,
    ]
    return sql<string>`(${sql.join(parts.map(text), sql` || '|' || `)})`
  }

  private countOf(table: AnyTable, wf: AnyTable): SQL<number> {
    const t = aliasedTable(table, 'icn')
    return sql<number>`(select count(*) from ${aliasedFrom(t)} where ${t.workflowId} = ${wf.id})`.mapWith(
      Number,
    )
  }

  private runFields(r: AnyTable): Record<string, SQL | unknown> {
    return {
      id: r.id,
      status: r.status,
      createdAt: isoText(this.dialect, r.createdAt),
      updatedAt: isoText(this.dialect, r.updatedAt),
    }
  }

  /** The newest `limit` runs as a JSON list, each the named fields. */
  private runsOf(
    fields: Record<string, SQL | unknown>,
    r: AnyTable,
    where: SQL,
    limit: number,
    joins: SQL = sql``,
  ): SQL {
    const keys = Object.keys(fields)
    const columns = sql.join(
      keys.map((key) => sql`${fields[key]} as ${sql.identifier(key)}`),
      sql`, `,
    )
    const inner = sql`select ${columns} from ${aliasedFrom(r)} ${joins} where ${where} order by ${r.createdAt} desc, ${r.id} desc limit ${limit}`
    const column = (key: string) => sql`x.${sql.identifier(key)}`
    const list = jsonArrayOf(
      this.dialect,
      Object.fromEntries(keys.map((key) => [key, column(key)])),
      sql`${column('createdAt')} desc, ${column('id')} desc`,
    )
    return sql`(select ${list} from (${inner}) x)`
  }
}

function isLive(d: AnyTable): SQL {
  return sql`${d.id} in (select ${LIVE.id} ${FROM_LIVE})`
}

function lockedIs(v: AnyTable): SQL {
  return sql`(coalesce(${v.locked}, 0) = 1)`
}

/** Rows older than the cursor's, newest first; every row without one. */
function afterCursor(t: AnyTable, cursor?: string | null): SQL | undefined {
  if (!cursor) return undefined
  const { id, timestamp } = decodeCursor(cursor)
  return or(lt(t.createdAt, timestamp), and(eq(t.createdAt, timestamp), lt(t.id, id)))
}

function msOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value)
}
