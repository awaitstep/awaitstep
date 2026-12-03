import { eq, desc, and, or, lt, inArray, sql } from 'drizzle-orm'
import type {
  ActiveRunForSync,
  Connection,
  CreateRunData,
  RunDetail,
  RunMove,
  RunStateRow,
  RunsByWorkflowFilter,
  RunTrigger,
  WorkflowRun,
} from '../types.js'
import type { PaginationParams, PaginatedResult } from '../pagination.js'
import { clampLimit, decodeCursor, paginateResults } from '../pagination.js'
import { RUN_END_REPORTED } from '../types.js'
import { latestDeployedName, latestDeploymentSnapshot } from './deployment-snapshot.js'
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
  ) {}

  /**
   * The sync row's select list and joins: the run, its workflow's name and
   * place, its snapshot, and its account, joined only when that account is
   * the given organization's.
   */
  private syncQuery(connections: AnyTable, organizationId: string) {
    const runs = this.table
    const workflows = this.workflowsTable
    const deployments = this.deploymentsTable
    const place = this.placeTables
    if (!workflows || !deployments || !place) {
      throw new Error('RunsAdapter needs workflows, deployments and place tables for sync queries')
    }
    const { projects: p, workspaces: w, organization: o } = place
    return this.db
      .select({
        run: runs,
        reported: runs.reported,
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
        connection: connections,
      })
      .from(runs)
      .innerJoin(workflows, eq(runs.workflowId, workflows.id))
      .leftJoin(p, eq(p.id, workflows.projectId))
      .leftJoin(o, eq(o.id, p.organizationId))
      .leftJoin(w, and(eq(w.id, workflows.workspaceId), eq(w.projectId, p.id)))
      .leftJoin(
        connections,
        and(eq(connections.id, runs.connectionId), eq(connections.organizationId, organizationId)),
      )
  }

  async create(data: CreateRunData): Promise<WorkflowRun> {
    const row = this.rowOf(data)
    await this.db.insert(this.table).values(row)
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
      .values(row)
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
   * One run's sync row with its account, read together — the account only
   * when it is the organization's (null otherwise), credentials as stored.
   */
  async getForSyncWithAccount(
    runId: string,
    workflowId: string,
    organizationId: string,
    connections: AnyTable,
  ): Promise<{ entry: ActiveRunForSync; connection: Connection | null } | null> {
    const rows = await this.syncQuery(connections, organizationId)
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
      // A status set here stands: an end the run reported is no longer waiting to be confirmed.
      ...(data.status !== undefined && { reported: this.confirmed() }),
    }
    // One statement: the write says whether the run exists, no read back.
    const rows = await this.db
      .update(this.table)
      .set(updates)
      .where(eq(this.table.id, id))
      .returning({ id: this.table.id })
    if (rows.length === 0) throw new Error(`WorkflowRun ${id} not found`)
  }

  /** `reported` without an end waiting to be confirmed. */
  private confirmed() {
    const { reported } = this.table
    return sql`case when ${reported} >= ${RUN_END_REPORTED} then 1 else ${reported} end`
  }

  /**
   * Confirms an end that was only the run's own report's, with what its
   * provider had of it, in one guarded statement: of two that read the run at
   * once, one confirms it, and neither does when the run has moved on from
   * the end they read.
   */
  async confirmEnd(
    id: string,
    endedAs: string,
    said: { output?: string; error?: string; updatedAt?: string } = {},
  ): Promise<boolean> {
    const t = this.table
    const rows = await this.db
      .update(t)
      .set({ ...said, reported: 1 })
      .where(and(eq(t.id, id), eq(t.status, endedAs), eq(t.reported, RUN_END_REPORTED)))
      .returning({ id: t.id })
    return rows.length > 0
  }

  /**
   * Writes `data` only while the run is still in `fromStatus` — one guarded
   * statement — and says whether it did: of two syncs seeing the same
   * change, one moves the run and the other learns it was beaten.
   */
  async updateFromStatus(
    id: string,
    fromStatus: string,
    { endUnconfirmed, ...data }: RunMove,
  ): Promise<boolean> {
    const updates = {
      // One set going again after it failed no longer has that failure, and has yet to say it is over.
      ...(TERMINAL_RUN_STATUSES.includes(fromStatus) && {
        error: null,
        reported: this.confirmed(),
      }),
      ...data,
      ...(endUnconfirmed && { reported: RUN_END_REPORTED }),
      updatedAt: data.updatedAt ?? new Date().toISOString(),
    }
    const rows = await this.db
      .update(this.table)
      .set(updates)
      .where(and(eq(this.table.id, id), eq(this.table.status, fromStatus)))
      .returning({ id: this.table.id })
    return rows.length > 0
  }
}
