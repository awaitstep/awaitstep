import {
  eq,
  desc,
  and,
  or,
  lt,
  lte,
  gte,
  notExists,
  inArray,
  isNull,
  isNotNull,
  aliasedTable,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { Deployment, DeploymentInFlightRow, DeploymentListItem } from '../types.js'
import type { DeploymentLibraryVersion } from '../library-types.js'
import {
  IN_FLIGHT_DEPLOYMENT_STATUSES,
  INTERRUPTED_DEPLOY_ERROR,
  INTERRUPTED_UPLOAD_ERROR,
  STALE_DEPLOY_MS,
  type CancelDeploymentAnswer,
  type CancelDeploymentOutcome,
  type SettleDeploymentData,
  type StartDeploymentData,
  type StartDeploymentResult,
} from '../deployment-status.js'
import { isUniqueViolation } from '../db-errors.js'
import { atomically, atomicallyReturning } from './atomic.js'
import { boundFields, insertWhereQuery } from './insert-where.js'
import { aliasedFrom, type Dialect } from './json-array.js'
import { sameNamedAccount } from './live-lock.js'
import { joinsNewestOf } from './newest-per-parent.js'
import { chunked, rowsPerInsert } from './statement-params.js'
import type { PaginationParams, PaginatedResult } from '../pagination.js'
import { clampLimit, decodeCursor, paginateResults } from '../pagination.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export class DeploymentsAdapter {
  constructor(
    private db: AnyTable,
    private table: AnyTable,
    private user: AnyTable,
    private versions: AnyTable,
    private connections: AnyTable,
    private workflows: AnyTable,
    private projects: AnyTable,
    private libraryVersions: AnyTable,
    private reportKeys: AnyTable,
    private configs: AnyTable,
    private dialect: Dialect = 'sqlite',
  ) {}

  async create(data: {
    id: string
    workflowId: string
    versionId: string
    /** The version's number, kept on the row once the version is deleted. */
    versionNumber: number
    connectionId: string
    serviceName: string
    serviceUrl?: string
    /** The provider's name for what was deployed, which its runs are found under. */
    deployedName?: string
    status: string
    error?: string
    configSnapshot?: string
    /** The user who deployed it. */
    createdBy?: string
    /** The library versions it bundled, written with it. */
    libraryVersions?: DeploymentLibraryVersion[]
  }): Promise<Deployment> {
    const now = new Date().toISOString()
    const row = {
      id: data.id,
      workflowId: data.workflowId,
      versionId: data.versionId,
      versionNumber: data.versionNumber,
      connectionId: data.connectionId,
      serviceName: data.serviceName,
      serviceUrl: data.serviceUrl ?? null,
      deployedName: data.deployedName ?? null,
      entryClass: null,
      status: data.status,
      error: data.error ?? null,
      configSnapshot: data.configSnapshot ?? null,
      createdBy: data.createdBy ?? null,
      createdAt: now,
      takenDownAt: null,
      takenDownBy: null,
      startedAt: null,
      cancelledBy: null,
      cancelledAt: null,
    }
    const library = (data.libraryVersions ?? []).map((entry) => ({
      deploymentId: data.id,
      itemId: entry.itemId,
      slug: entry.slug,
      version: entry.version,
    }))
    // Chunked: D1 binds at most 100 parameters per statement, and a bundle
    // reaches up to 100 items of 4 columns each.
    await atomically(this.db, (tx) => [
      tx.insert(this.table).values(row),
      ...chunked(library, rowsPerInsert(this.libraryVersions)).map((some) =>
        tx.insert(this.libraryVersions).values(some),
      ),
    ])
    return row
  }

  listByWorkflow(
    workflowId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<DeploymentListItem>> {
    return this.listed(() => [eq(this.table.workflowId, workflowId)], pagination, false)
  }

  /**
   * Every deployment in the project (or one of its workspaces), newest first,
   * as a workflow's own list shows them. `visible` narrows to the workflows
   * someone can open: it is given the workflow row's workspace column.
   */
  listByProject(
    projectId: string,
    pagination?: PaginationParams,
    scope: { workspaceId?: string; visible?: (workspaceId: SQL) => SQL } = {},
  ): Promise<PaginatedResult<DeploymentListItem>> {
    return this.listed(
      (wf) => [
        eq(wf.projectId, projectId),
        scope.workspaceId ? eq(wf.workspaceId, scope.workspaceId) : undefined,
        scope.visible?.(sql`${wf.workspaceId}`),
      ],
      pagination,
      true,
    )
  }

  /**
   * One page of deployments under `where`, which is given the workflow each belongs to. Over
   * `manyWorkflows`, each gives only its own newest page's worth (`joinsNewestOf`).
   */
  private async listed(
    where: (workflow: AnyTable) => (SQL | undefined)[],
    pagination: PaginationParams | undefined,
    manyWorkflows: boolean,
  ): Promise<PaginatedResult<DeploymentListItem>> {
    const limit = clampLimit(pagination?.limit)
    const wf = aliasedTable(this.workflows, 'dlw')
    const conditions = where(wf)
    const cursor = pagination?.cursor ? decodeCursor(pagination.cursor) : null
    if (cursor) {
      conditions.push(
        or(
          lt(this.table.createdAt, cursor.timestamp),
          and(eq(this.table.createdAt, cursor.timestamp), lt(this.table.id, cursor.id)),
        )!,
      )
    }
    const ofWorkflow = manyWorkflows
      ? joinsNewestOf(this.dialect, {
          child: this.table,
          alias: 'dln',
          parentKey: 'workflowId',
          parentId: wf.id,
          take: limit + 1,
          cursor,
        })
      : eq(wf.id, this.table.workflowId)
    // Who deployed it, which version (its number and lock) and its account's name — only
    // an account of the workflow's organization — in the same statement. A deleted
    // version's number comes from the row itself.
    const p = aliasedTable(this.projects, 'dlp')
    const c = aliasedTable(this.connections, 'dlc')
    const canceller = aliasedTable(this.user, 'dlcu')
    const rows: DeploymentListItem[] = await this.db
      .select({
        id: this.table.id,
        workflowId: this.table.workflowId,
        versionId: this.table.versionId,
        connectionId: this.table.connectionId,
        serviceName: this.table.serviceName,
        // A row left running by a server that stopped reads as the interrupted failure it is.
        ...staleView(this.table),
        createdAt: this.table.createdAt,
        startedAt: this.table.startedAt,
        takenDownAt: this.table.takenDownAt,
        createdByName: this.user.name,
        cancelledByName: canceller.name,
        version: sql<
          number | null
        >`coalesce(${this.versions.version}, ${this.table.versionNumber})`,
        versionLocked: this.versions.locked,
        // Named here so a taken-down row on an account the project dropped still says which.
        connectionName: c.name,
      })
      .from(this.table)
      .leftJoin(this.user, eq(this.user.id, this.table.createdBy))
      .leftJoin(canceller, eq(canceller.id, this.table.cancelledBy))
      .leftJoin(this.versions, eq(this.versions.id, this.table.versionId))
      .innerJoin(wf, ofWorkflow)
      .innerJoin(p, eq(p.id, wf.projectId))
      .leftJoin(c, and(eq(c.id, this.table.connectionId), eq(c.organizationId, p.organizationId)))
      .where(and(...conditions))
      .orderBy(desc(this.table.createdAt), desc(this.table.id))
      .limit(limit + 1)
    return paginateResults(rows, limit, (r) => r.createdAt)
  }

  /**
   * Records a deploy as it starts: its row in `deploying`, with the library
   * versions it bundles. In the same unit, this workflow's deploys still
   * marked running but started before `staleBefore` — left by a server that
   * stopped mid-deploy — are settled as failed. The partial unique index on
   * `(workflow_id)` where the status is in flight is what makes one deploy at
   * a time race-proof: a second insert violates it and answers `busy` with the
   * running row's id, never a check-then-insert.
   *
   * The running row is read only on a conflict: the refused unit wrote
   * nothing, so the read can't be folded into it. When that read finds no
   * running deploy, the one that refused this start settled in between, and
   * the start is tried once more. A unique violation that no running deploy
   * explains (a duplicate id, a repeated library entry) is thrown as is,
   * never answered as `busy`.
   *
   * With `builtFrom`, the row is written only while the version still holds
   * that text and is not locked, checked in the insert itself: between the build and this row
   * nothing keeps a version that never went out from being saved over, and
   * the row is what keeps it from then on. A version that moved answers
   * `moved`, with nothing recorded.
   */
  async start(data: StartDeploymentData, staleBefore: string): Promise<StartDeploymentResult> {
    for (let attempt = 1; ; attempt++) {
      try {
        const recorded = await this.record(data, staleBefore)
        return recorded ? { busy: null } : { busy: null, moved: true }
      } catch (error) {
        if (!isUniqueViolation(error)) throw error
        const running = await this.runningId(data.workflowId)
        if (running) return { busy: { deploymentId: running } }
        if (attempt >= 2) throw error
      }
    }
  }

  /** The id of the workflow's in-flight deploy; null when none runs. */
  private async runningId(workflowId: string): Promise<string | null> {
    const rows: Array<{ id: string }> = await this.db
      .select({ id: this.table.id })
      .from(this.table)
      .where(
        and(
          eq(this.table.workflowId, workflowId),
          inArray(this.table.status, [...IN_FLIGHT_DEPLOYMENT_STATUSES]),
        ),
      )
      .limit(1)
    return rows[0]?.id ?? null
  }

  /**
   * `start`'s one unit: settles stale running rows, inserts the row, its report key and library.
   * False when the version no longer holds `builtFrom`: the row and what follows it were not written.
   */
  private async record(data: StartDeploymentData, staleBefore: string): Promise<boolean> {
    const now = new Date().toISOString()
    const row = {
      id: data.id,
      workflowId: data.workflowId,
      versionId: data.versionId,
      versionNumber: data.versionNumber,
      connectionId: data.connectionId,
      serviceName: '',
      serviceUrl: null,
      deployedName: null,
      entryClass: null,
      status: 'deploying',
      error: null,
      configSnapshot: data.configSnapshot ?? null,
      createdBy: data.createdBy ?? null,
      createdAt: now,
      takenDownAt: null,
      takenDownBy: null,
      startedAt: now,
      cancelledBy: null,
      cancelledAt: null,
    }
    const library = (data.libraryVersions ?? []).map((entry) => ({
      deploymentId: data.id,
      itemId: entry.itemId,
      slug: entry.slug,
      version: entry.version,
    }))
    const v = this.versions
    const w = this.workflows
    const built =
      data.builtFrom === undefined
        ? undefined
        : and(eq(v.id, data.versionId), eq(v.ir, data.builtFrom), eq(v.locked, 0))
    // What follows the row is written only where the row was.
    const follows = (tx: AnyTable, table: AnyTable, values: Record<string, unknown>) =>
      tx
        .insert(table)
        .select(
          tx.select(boundFields(table, values)).from(this.table).where(eq(this.table.id, data.id)),
        )
    let rowAt = 0
    const results = await atomicallyReturning<unknown>(this.db, (tx) => {
      const statements = [
        // On Postgres a save holds the workflow's row for its unit: holding it
        // here too makes the two take turns, so the insert's check and a
        // save's "no deploy on its way" each see what the other wrote.
        ...(built && this.dialect === 'pg'
          ? [tx.select({ id: w.id }).from(w).where(eq(w.id, data.workflowId)).for('no key update')]
          : []),
        tx
          .update(this.table)
          .set({ status: 'failed', error: interruptedError(this.table) })
          .where(
            and(
              eq(this.table.workflowId, data.workflowId),
              inArray(this.table.status, [...IN_FLIGHT_DEPLOYMENT_STATUSES]),
              // A running row with no `started_at` is an orphan from before
              // deploys were recorded as they ran: it reads as stale everywhere
              // else, so it is settled here too (as `staleWhere` treats it).
              or(isNull(this.table.startedAt), lt(this.table.startedAt, staleBefore)),
            ),
          )
          .returning({ id: this.table.id }),
      ]
      rowAt = statements.length
      statements.push(
        built
          ? insertWhereQuery(tx, this.table, row, v, built)
          : tx.insert(this.table).values(row).returning({ id: this.table.id }),
        // A first deploy there has no key yet for its reports to be read under: its own stands until one is
        // live. Where a key exists it is the live deploy's, and this deploy's is good by its row (`keyHolds`).
        ...(data.reports
          ? [
              follows(tx, this.reportKeys, {
                workflowId: data.workflowId,
                connectionId: data.connectionId,
                key: data.id,
                createdAt: now,
              })
                .onConflictDoNothing()
                .returning({ key: this.reportKeys.key }),
            ]
          : []),
        ...library.map((entry) =>
          follows(tx, this.libraryVersions, entry).returning({
            itemId: this.libraryVersions.itemId,
          }),
        ),
      )
      return statements
    })
    return (results[rowAt]?.length ?? 0) > 0
  }

  /**
   * Moves a running deploy to `uploading`, the point after which it can no
   * longer be cancelled. False when a cancel got there first (the row is
   * `cancelling`): the deploy must stop without uploading.
   */
  async markUploading(id: string): Promise<boolean> {
    const rows = await this.db
      .update(this.table)
      .set({ status: 'uploading' })
      .where(and(eq(this.table.id, id), eq(this.table.status, 'deploying')))
      .returning({ id: this.table.id })
    return rows.length === 1
  }

  /**
   * Settles a deploy with how it ended. `created_at` becomes the moment it
   * settled, which is what "live" and every history ordering read. A
   * success stores the settings it went out with (`remember`) in the same
   * unit, so the row never says live beside the settings of the deploy before.
   */
  async settle(id: string, outcome: SettleDeploymentData): Promise<void> {
    const t = this.table
    const k = this.reportKeys
    const settled = aliasedTable(t, 'settled')
    await atomically(this.db, (tx) => {
      const update = tx
        .update(t)
        .set({
          status: outcome.status,
          serviceName: outcome.serviceName ?? '',
          serviceUrl: outcome.serviceUrl ?? null,
          deployedName: outcome.deployedName ?? null,
          entryClass: outcome.entryClass ?? null,
          error: outcome.error ?? null,
          createdAt: new Date().toISOString(),
        })
        .where(eq(t.id, id))
      // A takedown meanwhile left the key to this deploy, which didn't come to need it. The key's row is
      // named by its own primary key, read off the deploy, so only that row is looked at.
      const ofDeploy = (column: AnyTable) =>
        sql`(select ${column} from ${aliasedFrom(settled)} where ${settled.id} = ${id})`
      const its = and(
        eq(k.workflowId, ofDeploy(settled.workflowId)),
        eq(k.connectionId, ofDeploy(settled.connectionId)),
      )
      if (outcome.status === 'success') {
        const remembered = outcome.remember ? [this.rememberQuery(tx, id, outcome.remember)] : []
        if (!outcome.reports) return [update, ...remembered]
        // Live: this deploy's key is the workflow's only one there. What the deploy before was given, and
        // anyone who read it, reports no more. Written whether or not a key is there: a takedown or another
        // deploy's failure may have taken it while this one was on its way.
        const live = tx
          .insert(k)
          .select(
            this.db
              .select({
                workflowId: settled.workflowId,
                connectionId: settled.connectionId,
                key: settled.id,
                createdAt: sql`${new Date().toISOString()}`.as('created_at'),
              })
              .from(settled)
              // Its account deleted meanwhile: nothing there to report to.
              .where(and(eq(settled.id, id), isNotNull(settled.connectionId))),
          )
          .onConflictDoUpdate({
            target: [k.workflowId, k.connectionId],
            set: { key: sql`excluded.key` },
          })
        return [update, live, ...remembered]
      }
      const held = this.heldBy(eq(t.workflowId, k.workflowId), eq(t.connectionId, k.connectionId))
      // Not live: its own key reports no more from here on (a key holds only for a deploy on its way or
      // live). The row goes when no other deploy there has a use for it.
      return [update, tx.delete(k).where(and(its, notExists(held)))]
    })
  }

  /**
   * The workflow's settings for the deploy's account, over the ones stored.
   * The pair is read off the deploy's own row; an account deleted meanwhile
   * (the row's is null then) has nothing to remember them for.
   */
  private rememberQuery(
    tx: AnyTable,
    id: string,
    remember: NonNullable<SettleDeploymentData['remember']>,
  ) {
    const c = this.configs
    const settled = aliasedTable(this.table, 'settled')
    return tx
      .insert(c)
      .select(
        this.db
          .select({
            ...boundFields(c, {
              id: remember.id,
              provider: remember.provider,
              config: remember.config,
              updatedAt: new Date().toISOString(),
              updatedBy: remember.updatedBy ?? null,
            }),
            workflowId: settled.workflowId,
            connectionId: settled.connectionId,
          })
          .from(settled)
          .where(and(eq(settled.id, id), isNotNull(settled.connectionId))),
      )
      .onConflictDoUpdate({
        target: [c.workflowId, c.connectionId],
        set: {
          provider: sql`excluded.provider`,
          config: sql`excluded.config`,
          updatedAt: sql`excluded.updated_at`,
          updatedBy: sql`excluded.updated_by`,
        },
      })
  }

  /** A deploy there that is live, or on its way: it holds the report key. */
  private heldBy(workflow: SQL, connection: SQL) {
    const t = this.table
    return this.db
      .select({ one: sql`1` })
      .from(t)
      .where(
        and(
          workflow,
          connection,
          or(
            eq(t.status, 'success'),
            and(
              inArray(t.status, [...IN_FLIGHT_DEPLOYMENT_STATUSES]),
              gte(t.startedAt, staleBefore()),
            ),
          ),
        ),
      )
  }

  /**
   * Asks a running deploy of this workflow to stop. Only a `deploying` row
   * started within the stale window changes (to `cancelling`, with who asked
   * and when); the statement returns the row either way, so one round trip
   * says what it found — and, by reading back its own `cancelled_at`, whether
   * this ask was the one that stopped it. A row left running past that window
   * was interrupted: nothing is there to stop.
   */
  async requestCancel(
    workflowId: string,
    id: string,
    userId: string | null,
  ): Promise<CancelDeploymentAnswer> {
    const t = this.table
    const cutoff = staleBefore()
    const now = new Date().toISOString()
    const cancellable = sql`${t.status} = 'deploying' and ${t.startedAt} >= ${cutoff}`
    const rows: Array<{
      status: string
      startedAt: string | null
      versionNumber: number | null
      cancelledAt: string | null
    }> = await this.db
      .update(t)
      .set({
        status: sql`case when ${cancellable} then 'cancelling' else ${t.status} end`,
        cancelledBy: sql`case when ${cancellable} then ${userId} else ${t.cancelledBy} end`,
        cancelledAt: sql`case when ${cancellable} then ${now} else ${t.cancelledAt} end`,
      })
      .where(and(eq(t.id, id), eq(t.workflowId, workflowId)))
      .returning({
        status: t.status,
        startedAt: t.startedAt,
        versionNumber: t.versionNumber,
        cancelledAt: t.cancelledAt,
      })
    const row = rows[0]
    if (!row) return { outcome: 'not_found', versionNumber: null, asked: false }
    const asked = row.cancelledAt !== null && Date.parse(row.cancelledAt) === Date.parse(now)
    const answer = (outcome: CancelDeploymentOutcome): CancelDeploymentAnswer => ({
      outcome,
      versionNumber: row.versionNumber,
      asked,
    })
    const running = (IN_FLIGHT_DEPLOYMENT_STATUSES as readonly string[]).includes(row.status)
    if (running && isStale(row.startedAt, cutoff)) return answer('interrupted')
    if (row.status === 'cancelling') return answer('cancelling')
    if (row.status === 'uploading') return answer('uploading')
    return answer('finished')
  }

  /** A deployment's status, or null when the row is gone. */
  async readStatus(id: string): Promise<string | null> {
    const rows: Array<{ status: string }> = await this.db
      .select({ status: this.table.status })
      .from(this.table)
      .where(eq(this.table.id, id))
      .limit(1)
    return rows[0]?.status ?? null
  }

  /**
   * The workflow's running deploy, as the deploy page shows it: the version
   * going out, the account, who started it and when. One statement: the
   * connection is joined only when it belongs to the workflow's organization,
   * and a row left running past the stale window reads as nothing (a new
   * deploy may start). Null when no deploy is in flight.
   */
  async readInFlight(workflowId: string): Promise<DeploymentInFlightRow | null> {
    const t = this.table
    const wf = aliasedTable(this.workflows, 'difw')
    const p = aliasedTable(this.projects, 'difp')
    const c = aliasedTable(this.connections, 'difc')
    const rows: DeploymentInFlightRow[] = await this.db
      .select({
        deploymentId: t.id,
        status: t.status,
        version: t.versionNumber,
        accountName: c.name,
        startedByName: this.user.name,
        startedAt: t.startedAt,
      })
      .from(t)
      .innerJoin(wf, eq(wf.id, t.workflowId))
      .innerJoin(p, eq(p.id, wf.projectId))
      .leftJoin(c, and(eq(c.id, t.connectionId), eq(c.organizationId, p.organizationId)))
      .leftJoin(this.user, eq(this.user.id, t.createdBy))
      .where(
        and(
          eq(t.workflowId, workflowId),
          inArray(t.status, [...IN_FLIGHT_DEPLOYMENT_STATUSES]),
          freshWhere(t, staleBefore()),
        ),
      )
      .limit(1)
    return rows[0] ?? null
  }

  /**
   * Marks the workflow's successful deployments on one account, made before
   * `before`, as taken down — by whom and when. The rows stay as its history.
   * The worker is already destroyed when this runs, so it records that rather
   * than refuse: a lock set meanwhile would leave the rows saying live while
   * nothing answers. Answers whether anything changed (false when another
   * take down got there first).
   */
  async takeDownOnConnection(
    workflowId: string,
    connectionId: string,
    before: string,
    takenDownBy: string | null,
    options: { left?: boolean } = {},
  ): Promise<boolean> {
    const k = this.reportKeys
    const t = this.table
    const held = this.heldBy(eq(t.workflowId, workflowId), eq(t.connectionId, k.connectionId))
    // Every connection to that account: they all reached the one Worker that is gone now. One that was
    // left running is still there for the others to take down.
    const named = aliasedTable(this.connections, 'tdn')
    const sibling = aliasedTable(this.connections, 'tds')
    const others = options.left ? sql`` : sql` or ${sameNamedAccount('tds', 'tdn')}`
    const reaching = sql`(select ${sibling.id} from ${aliasedFrom(sibling)} inner join ${aliasedFrom(named)} on ${named.id} = ${connectionId} where ${sibling.id} = ${named.id}${others})`
    const [updated] = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      tx
        .update(this.table)
        .set({ status: 'taken_down', takenDownAt: new Date().toISOString(), takenDownBy })
        .where(
          and(
            eq(this.table.workflowId, workflowId),
            sql`${this.table.connectionId} in ${reaching}`,
            eq(this.table.status, 'success'),
            lte(this.table.createdAt, before),
          ),
        )
        .returning({ id: this.table.id }),
      // Nothing left there may report any more.
      tx
        .delete(k)
        .where(
          and(
            eq(k.workflowId, workflowId),
            sql`${k.connectionId} in ${reaching}`,
            lte(k.createdAt, before),
            notExists(held),
          ),
        )
        .returning({ workflowId: k.workflowId }),
    ])
    return updated.length > 0
  }
}

/** Running rows started before this were left by a server that stopped. */
function staleBefore(): string {
  return new Date(Date.now() - STALE_DEPLOY_MS).toISOString()
}

function staleWhere(t: AnyTable, cutoff: string) {
  return sql`${t.status} in (${sql.join(
    IN_FLIGHT_DEPLOYMENT_STATUSES.map((s) => sql`${s}`),
    sql`, `,
  )}) and (${t.startedAt} is null or ${t.startedAt} < ${cutoff})`
}

/** A running row still within the stale window: the complement of `staleWhere`. */
function freshWhere(t: AnyTable, cutoff: string) {
  return sql`${t.startedAt} is not null and ${t.startedAt} >= ${cutoff}`
}

function isStale(startedAt: string | null, cutoff: string): boolean {
  return startedAt === null || new Date(startedAt).getTime() < new Date(cutoff).getTime()
}

function interruptedError(t: AnyTable) {
  return sql`case when ${t.status} = 'uploading' then ${INTERRUPTED_UPLOAD_ERROR} else ${INTERRUPTED_DEPLOY_ERROR} end`
}

/**
 * A deployment's status and error as lists show them. A deploy still marked
 * running long past any deploy's length was left by a server that stopped:
 * it reads as the interrupted failure it is, and one stopped mid-upload says
 * it may have reached the account.
 */
export function staleView(t: AnyTable) {
  const stale = staleWhere(t, staleBefore())
  return {
    status: sql<string>`case when ${stale} then 'failed' else ${t.status} end`,
    error: sql<string | null>`case when ${stale} then ${interruptedError(t)} else ${t.error} end`,
  }
}
