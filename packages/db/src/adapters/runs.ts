import { eq, desc, and, or, lt, inArray, notInArray, sql } from 'drizzle-orm'
import type {
  CreateRunData,
  FailurePlace,
  RunDetail,
  RunOutcome,
  RunsByWorkflowFilter,
  RunTrigger,
  WorkflowRun,
} from '../types.js'
import type { PaginationParams, PaginatedResult } from '../pagination.js'
import { clampLimit, decodeCursor, paginateResults } from '../pagination.js'
import type { RunFailure } from '../types.js'
import { FAILED_RUN_STATUSES, TERMINAL_RUN_STATUSES } from './overview-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/**
 * A run the app starts has no steps yet: its deliveries count what they carry from nothing (see
 * `stepsUpsert` in run-deliveries.ts), where a null would have every one of them read the run's steps.
 */
const NO_STEPS_SAID = { stepsSaid: 0, stepNamesSaid: 0, stepOutputsSaid: 0, stepDetailsSaid: 0 }

export class RunsAdapter {
  constructor(
    private db: AnyTable,
    private table: AnyTable,
    private workflowsTable?: AnyTable,
    private deploymentsTable?: AnyTable,
    private placeTables?: { projects: AnyTable; workspaces: AnyTable; organization: AnyTable },
    private stepsTable?: AnyTable,
  ) {}

  async create(data: CreateRunData): Promise<WorkflowRun> {
    const row = this.rowOf(data)
    await this.db.insert(this.table).values({ ...row, ...NO_STEPS_SAID })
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
      // A run taken over keeps what its deliveries have said: the conflict sets none of it.
      .values({ ...row, ...NO_STEPS_SAID })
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
   * How one recorded run came out, with its workflow's kind, name and place: what telling of its failure
   * takes, in one read. Null when the run is not that workflow's, or the workflow not that organization's.
   */
  async getOutcome(
    runId: string,
    workflowId: string,
    organizationId: string,
  ): Promise<RunOutcome | null> {
    const r = this.table
    const rows = await this.failureQuery(
      workflowId,
      organizationId,
      { status: r.status, error: r.error, workflowKind: this.workflowsTable!.kind },
      runId,
    )
    return (rows[0] as RunOutcome | undefined) ?? null
  }

  /**
   * A workflow's name and place, for telling of a failure that has no run to
   * read them from (a function call counted, not recorded); null when the
   * workflow is not that organization's.
   */
  async getFailurePlace(workflowId: string, organizationId: string): Promise<FailurePlace | null> {
    const rows = await this.failureQuery(workflowId, organizationId, {})
    return (rows[0] as FailurePlace | undefined) ?? null
  }

  /**
   * The same for a run that failed, with the step it stopped at: the last of its steps to fail, null when
   * none did. Null when the run's workflow is not that organization's.
   */
  async getRunFailure(
    runId: string,
    workflowId: string,
    organizationId: string,
  ): Promise<RunFailure | null> {
    const s = this.stepsTable
    if (!s) throw new Error('RunsAdapter needs the steps table for run failures')
    const rows = await this.failureQuery(workflowId, organizationId, {
      step: sql<
        string | null
      >`(select ${s.stepName} from ${s} where ${s.runId} = ${runId} and ${s.status} = 'errored' order by ${s.endedAt} desc, ${s.id} desc limit 1)`,
    })
    return (rows[0] as RunFailure | undefined) ?? null
  }

  /**
   * A workflow's name and place with `more` beside them, only when it is that organization's. With `runId`
   * the run is joined too, and there is a row only when it is that workflow's.
   */
  private failureQuery(
    workflowId: string,
    organizationId: string,
    more: Record<string, unknown>,
    runId?: string,
  ) {
    const workflows = this.workflowsTable
    const place = this.placeTables
    if (!workflows || !place) {
      throw new Error('RunsAdapter needs workflows and place tables for failure places')
    }
    const r = this.table
    const { projects: p, workspaces: w, organization: o } = place
    const from = this.db
      .select({
        workflowName: workflows.name,
        ...more,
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
    const joined =
      runId === undefined
        ? from
        : from.innerJoin(r, and(eq(r.id, runId), eq(r.workflowId, workflows.id)))
    return joined
      .leftJoin(o, eq(o.id, p.organizationId))
      .leftJoin(w, and(eq(w.id, workflows.workspaceId), eq(w.projectId, p.id)))
      .where(eq(workflows.id, workflowId))
      .limit(1)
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

  /**
   * A control button's status, with when it was pressed. False when the run has ended, or is not there: an
   * end stands, whatever was pressed after it. One statement, so a run that ends meanwhile is not written over.
   */
  async control(id: string, status: string, at: number): Promise<boolean> {
    const rows = await this.db
      .update(this.table)
      .set({ status, controlAt: at, updatedAt: new Date(at).toISOString() })
      .where(and(eq(this.table.id, id), notInArray(this.table.status, [...TERMINAL_RUN_STATUSES])))
      .returning({ id: this.table.id })
    return rows.length > 0
  }
}
