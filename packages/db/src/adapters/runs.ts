import { eq, desc, and, or, lt, inArray, notInArray, sql } from 'drizzle-orm'
import type {
  ActiveRunForSync,
  Connection,
  CreateRunData,
  RunDetail,
  RunStateRow,
  RunsByWorkflowFilter,
  RunTrigger,
  WorkflowRun,
} from '../types.js'
import type { PaginationParams, PaginatedResult } from '../pagination.js'
import { clampLimit, decodeCursor, paginateResults } from '../pagination.js'
import { latestDeployedName, latestDeploymentSnapshot } from './deployment-snapshot.js'
import { idList, type Dialect } from './json-array.js'
import { FAILED_RUN_STATUSES } from './overview-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

const TERMINAL_RUN_STATUSES = ['complete', 'errored', 'terminated']

export class RunsAdapter {
  constructor(
    private db: AnyTable,
    private table: AnyTable,
    private workflowsTable?: AnyTable,
    private deploymentsTable?: AnyTable,
    private placeTables?: { projects: AnyTable; workspaces: AnyTable; organization: AnyTable },
    private dialect: Dialect = 'sqlite',
  ) {}

  /**
   * The sync rows' select list and joins: the run, its workflow's name and
   * place, its snapshot — and, when asked, its account, joined only when that
   * account is the given organization's.
   */
  private syncQuery(account?: { connections: AnyTable; organizationId?: string }) {
    const runs = this.table
    const workflows = this.workflowsTable
    const deployments = this.deploymentsTable
    const place = this.placeTables
    if (!workflows || !deployments || !place) {
      throw new Error('RunsAdapter needs workflows, deployments and place tables for sync queries')
    }
    const { projects: p, workspaces: w, organization: o } = place
    const query = this.db
      .select({
        run: runs,
        workflowName: workflows.name,
        workflowKind: workflows.kind,
        // The run's own record of the name it started under; for older runs, its deploy's.
        deployedName: sql<
          string | null
        >`coalesce(${runs.deployedName}, ${latestDeployedName(deployments, runs)})`,
        configSnapshot: latestDeploymentSnapshot(deployments, runs),
        place: {
          organizationId: p.organizationId,
          orgSlug: o.slug,
          projectId: p.id,
          projectSlug: p.slug,
          projectName: p.name,
          workspaceId: w.id,
          workspaceSlug: w.slug,
          workspaceName: w.name,
        },
        ...(account && { connection: account.connections }),
      })
      .from(runs)
      .innerJoin(workflows, eq(runs.workflowId, workflows.id))
      .leftJoin(p, eq(p.id, workflows.projectId))
      .leftJoin(o, eq(o.id, p.organizationId))
      .leftJoin(w, and(eq(w.id, workflows.workspaceId), eq(w.projectId, p.id)))
    if (!account) return query
    const c = account.connections
    // The caller's organization when one asks; else the workflow's own (the background loop).
    const owner = account.organizationId ?? p.organizationId
    return query.leftJoin(c, and(eq(c.id, runs.connectionId), eq(c.organizationId, owner)))
  }

  async create(data: CreateRunData): Promise<WorkflowRun> {
    const row = this.rowOf(data)
    await this.db.insert(this.table).values({ ...row, checkAt: this.firstCheck(row, data) })
    return row
  }

  /**
   * The run, unless that workflow already has one on that instance and
   * account: then null and nothing written — one statement, so two requests
   * that started the same instance at once record it once. One its workflow
   * reported first is taken over: how it was started is known only here.
   */
  async createForInstance(data: CreateRunData): Promise<WorkflowRun | null> {
    const t = this.table
    const row = this.rowOf(data)
    const written = await this.db
      .insert(t)
      .values({ ...row, checkAt: this.firstCheck(row, data) })
      .onConflictDoUpdate({
        target: [t.workflowId, t.connectionId, t.instanceId],
        set: {
          trigger: sql`excluded.trigger`,
          params: sql`excluded.params`,
          contentType: sql`excluded.content_type`,
          deployedName: sql`excluded.deployed_name`,
        },
        setWhere: eq(t.trigger, 'direct'),
      })
      .returning({
        id: t.id,
        workflowId: t.workflowId,
        versionId: t.versionId,
        versionNumber: t.versionNumber,
        connectionId: t.connectionId,
        instanceId: t.instanceId,
        deployedName: t.deployedName,
        trigger: t.trigger,
        params: t.params,
        contentType: t.contentType,
        responseStatus: t.responseStatus,
        durationMs: t.durationMs,
        status: t.status,
        output: t.output,
        error: t.error,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
      })
    return written[0] ?? null
  }

  /** Due at once, unless it has ended or its provider tells of its end. */
  private firstCheck(row: WorkflowRun, data: CreateRunData): string | null {
    return data.unchecked || TERMINAL_RUN_STATUSES.includes(row.status) ? null : row.createdAt
  }

  private rowOf(data: CreateRunData): WorkflowRun {
    const now = new Date().toISOString()
    const row: WorkflowRun = {
      id: data.id,
      workflowId: data.workflowId,
      versionId: data.versionId,
      versionNumber: data.versionNumber,
      connectionId: data.connectionId,
      instanceId: data.instanceId,
      deployedName: data.deployedName ?? null,
      trigger: data.trigger ?? null,
      params: data.params ?? null,
      contentType: data.contentType ?? null,
      responseStatus: data.responseStatus ?? null,
      durationMs: data.durationMs ?? null,
      status: data.status,
      output: data.output ?? null,
      error: data.error ?? null,
      createdAt: data.createdAt ?? now,
      updatedAt: data.updatedAt ?? data.createdAt ?? now,
    }
    return row
  }

  async getById(id: string): Promise<WorkflowRun | null> {
    const rows = await this.db.select().from(this.table).where(eq(this.table.id, id)).limit(1)
    return rows[0] ?? null
  }

  async listByWorkflow(
    workflowId: string,
    pagination?: PaginationParams,
    filter?: RunsByWorkflowFilter,
  ): Promise<PaginatedResult<WorkflowRun>> {
    const limit = clampLimit(pagination?.limit)
    const conditions = [eq(this.table.workflowId, workflowId)]
    if (filter?.failed) conditions.push(inArray(this.table.status, [...FAILED_RUN_STATUSES]))
    if (pagination?.cursor) {
      const { id: cursorId, timestamp } = decodeCursor(pagination.cursor)
      conditions.push(
        or(
          lt(this.table.createdAt, timestamp),
          and(eq(this.table.createdAt, timestamp), lt(this.table.id, cursorId)),
        )!,
      )
    }
    const rows = await this.db
      .select()
      .from(this.table)
      .where(and(...conditions))
      .orderBy(desc(this.table.createdAt), desc(this.table.id))
      .limit(limit + 1)
    return paginateResults(rows, limit, (r) => r.createdAt)
  }

  /**
   * Runs by id, oldest first, each with its account (only one of its
   * workflow's own organization), in the same statement — credentials as
   * stored. An account that is not there comes back null, so its run can be
   * closed.
   */
  async listForSyncWithAccounts(
    connections: AnyTable,
    ids: string[],
  ): Promise<Array<{ entry: ActiveRunForSync; connection: Connection | null }>> {
    const rows = (await this.syncQuery({ connections })
      .where(
        and(
          sql`${this.table.id} in ${idList(this.dialect, ids)}`,
          notInArray(this.table.status, TERMINAL_RUN_STATUSES),
        ),
      )
      .orderBy(this.table.createdAt)) as Array<ActiveRunForSync & { connection: Connection | null }>
    return rows.map(({ connection, ...entry }) => ({
      entry,
      connection: connection?.id ? connection : null,
    }))
  }

  /**
   * One run's sync row with its account, read together — the account only
   * when it is the organization's (null otherwise), credentials as stored.
   */
  async getForSyncWithAccount(
    runId: string,
    workflowId: string,
    organizationId: string,
    connections: AnyTable,
  ): Promise<{ entry: ActiveRunForSync; connection: Connection | null } | null> {
    const rows = await this.syncQuery({ connections, organizationId })
      .where(and(eq(this.table.id, runId), eq(this.table.workflowId, workflowId)))
      .limit(1)
    const row = rows[0] as (ActiveRunForSync & { connection: Connection | null }) | undefined
    if (!row) return null
    const { connection, ...entry } = row
    return { entry, connection: connection?.id ? connection : null }
  }

  /**
   * A workflow's name and place, for telling of a failure that has no run to
   * read them from (a function call counted, not recorded); null when the
   * workflow is not that organization's.
   */
  async getFailurePlace(
    workflowId: string,
    organizationId: string,
  ): Promise<Pick<ActiveRunForSync, 'workflowName' | 'place'> | null> {
    const workflows = this.workflowsTable
    const place = this.placeTables
    if (!workflows || !place) {
      throw new Error('RunsAdapter needs workflows and place tables for failure places')
    }
    const { projects: p, workspaces: w, organization: o } = place
    const rows = await this.db
      .select({
        workflowName: workflows.name,
        place: {
          organizationId: p.organizationId,
          orgSlug: o.slug,
          projectId: p.id,
          projectSlug: p.slug,
          projectName: p.name,
          workspaceId: w.id,
          workspaceSlug: w.slug,
          workspaceName: w.name,
        },
      })
      .from(workflows)
      .innerJoin(p, and(eq(p.id, workflows.projectId), eq(p.organizationId, organizationId)))
      .leftJoin(o, eq(o.id, p.organizationId))
      .leftJoin(w, and(eq(w.id, workflows.workspaceId), eq(w.projectId, p.id)))
      .where(eq(workflows.id, workflowId))
      .limit(1)
    return (rows[0] as Pick<ActiveRunForSync, 'workflowName' | 'place'> | undefined) ?? null
  }

  /** One run of that workflow, in the columns its page shows; the workflow is checked in the WHERE. */
  async getDetail(runId: string, workflowId: string): Promise<RunDetail | null> {
    const r = this.table
    const rows = await this.db
      .select({
        id: r.id,
        workflowId: r.workflowId,
        versionId: r.versionId,
        versionNumber: r.versionNumber,
        connectionId: r.connectionId,
        instanceId: r.instanceId,
        status: r.status,
        output: r.output,
        error: r.error,
        trigger: r.trigger,
        hasParams: sql<number>`case when ${r.params} is null then 0 else 1 end`,
        responseStatus: r.responseStatus,
        durationMs: r.durationMs,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })
      .from(r)
      .where(and(eq(r.id, runId), eq(r.workflowId, workflowId)))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      ...row,
      trigger: row.trigger as RunTrigger | null,
      hasParams: Number(row.hasParams) === 1,
    }
  }

  /** What of that workflow's run moves while its page is open. */
  async getState(runId: string, workflowId: string): Promise<RunStateRow | null> {
    const r = this.table
    const rows = await this.db
      .select({ status: r.status, output: r.output, error: r.error, updatedAt: r.updatedAt })
      .from(r)
      .where(and(eq(r.id, runId), eq(r.workflowId, workflowId)))
      .limit(1)
    return (rows[0] as RunStateRow | undefined) ?? null
  }

  /**
   * The payload a run was started with — only when the run is that workflow's
   * and, given an account, was started on it. Null when no such run.
   */
  async getParams(
    runId: string,
    workflowId: string,
    connectionId?: string,
  ): Promise<{ params: string | null; contentType: string | null } | null> {
    const r = this.table
    const rows = await this.db
      .select({ params: r.params, contentType: r.contentType })
      .from(r)
      .where(
        and(
          eq(r.id, runId),
          eq(r.workflowId, workflowId),
          connectionId === undefined ? undefined : eq(r.connectionId, connectionId),
        ),
      )
      .limit(1)
    return rows[0] ?? null
  }

  async update(
    id: string,
    data: { status?: string; output?: string; error?: string; updatedAt?: string },
  ): Promise<void> {
    const updates = {
      ...data,
      updatedAt: data.updatedAt ?? new Date().toISOString(),
      ...(data.status !== undefined && this.checkAfterControl(data.status)),
    }
    // One statement: the write says whether the run exists, no read back.
    const rows = await this.db
      .update(this.table)
      .set(updates)
      .where(eq(this.table.id, id))
      .returning({ id: this.table.id })
    if (rows.length === 0) throw new Error(`WorkflowRun ${id} not found`)
  }

  /** As `checkAfter`, leaving alone an active run that is never looked at. */
  private checkAfterControl(status: string) {
    const next = this.checkAfter(status)
    if (next.checkAt === null) return next
    const t = this.table
    const now = this.dialect === 'pg' ? sql`${next.checkAt}::timestamp` : sql`${next.checkAt}`
    return {
      ...next,
      checkAt: sql`case when ${t.checkAt} is null and ${notInArray(t.status, TERMINAL_RUN_STATUSES)} then null else ${now} end`,
    }
  }

  /** Never again for a run that ended; at once, and from the start, for one set going. */
  private checkAfter(status: string): { checkAt: string | null; checkAttempts: number } {
    const ended = TERMINAL_RUN_STATUSES.includes(status)
    return { checkAt: ended ? null : new Date().toISOString(), checkAttempts: 0 }
  }

  /**
   * Writes `data` only while the run is still in `fromStatus` — one guarded
   * statement — and says whether it did: of two syncs seeing the same
   * change, one moves the run and the other learns it was beaten.
   */
  async updateFromStatus(
    id: string,
    fromStatus: string,
    data: { status: string; output?: string; error?: string; updatedAt?: string },
  ): Promise<boolean> {
    const updates = {
      // One set going again after it failed no longer has that failure, and has yet to say it is over.
      ...(TERMINAL_RUN_STATUSES.includes(fromStatus) && {
        error: null,
        reported: sql`case when ${this.table.reported} > 1 then 1 else ${this.table.reported} end`,
      }),
      ...data,
      updatedAt: data.updatedAt ?? new Date().toISOString(),
      // One that has only moved keeps its time; one that had ended starts over.
      ...((TERMINAL_RUN_STATUSES.includes(data.status) ||
        TERMINAL_RUN_STATUSES.includes(fromStatus)) &&
        this.checkAfter(data.status)),
    }
    const rows = await this.db
      .update(this.table)
      .set(updates)
      .where(and(eq(this.table.id, id), eq(this.table.status, fromStatus)))
      .returning({ id: this.table.id })
    return rows.length > 0
  }
}
