import { eq, desc, and, or, lt, inArray, notInArray, sql } from 'drizzle-orm'
import type {
  CreateRunData,
  FailurePlace,
  RunDetail,
  RunOutcome,
  RunListRow,
  RunsByWorkflowFilter,
  RunTrigger,
  WorkflowRun,
} from '../types.js'
import type { PaginationParams, PaginatedResult } from '../pagination.js'
import { clampLimit, decodeCursor, paginateResults } from '../pagination.js'
import type { RunFailure } from '../types.js'
import { listedRows, type Dialect } from './json-array.js'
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
    private dialect: Dialect = 'sqlite',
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
  ): Promise<PaginatedResult<RunListRow>> {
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
    const rows: RunListRow[] = await this.db
      .select({
        id: this.table.id,
        workflowId: this.table.workflowId,
        versionId: this.table.versionId,
        versionNumber: this.table.versionNumber,
        status: this.table.status,
        createdAt: this.table.createdAt,
        updatedAt: this.table.updatedAt,
      })
      .from(this.table)
      .where(and(...conditions))
      .orderBy(desc(this.table.createdAt), desc(this.table.id))
      .limit(limit + 1)
    return paginateResults(rows, limit, (r) => r.createdAt)
  }

  /**
   * How each recorded run came out, with its workflow's kind, name and place: what telling of its failure
   * takes, for all of them in one read. In the order asked; null where the run is not that workflow's, or
   * the workflow not that organization's.
   */
  async getOutcomes(
    refs: readonly { runId: string; workflowId: string; organizationId: string }[],
  ): Promise<Array<RunOutcome | null>> {
    const r = this.table
    return this.failureRows<RunOutcome>(
      refs,
      { status: r.status, error: r.error, workflowKind: this.workflowsTable?.kind },
      true,
    )
  }

  /** `getFailurePlace` for several workflows in one read, in the order asked; null where one is not that organization's. */
  async getFailurePlaces(
    refs: readonly { workflowId: string; organizationId: string }[],
  ): Promise<Array<FailurePlace | null>> {
    return this.failureRows<FailurePlace>(refs, {}, false)
  }

  /**
   * `failureQuery` for a list: the refs are one bound JSON parameter read as rows, each joined to its own
   * workflow in its own organization (and its own run, `withRun`), and answered at its place in the list.
   */
  private async failureRows<Row>(
    refs: readonly { workflowId: string; organizationId: string; runId?: string }[],
    more: Record<string, unknown>,
    withRun: boolean,
  ): Promise<Array<Row | null>> {
    if (refs.length === 0) return []
    const { workflows, p, w, o } = this.failureTables()
    const r = this.table
    const { listed, at } = listedRows(
      this.dialect,
      refs.map(({ workflowId, organizationId, runId }, position) => ({
        position,
        workflowId,
        organizationId,
        ...(withRun && { runId }),
      })),
    )
    const from = this.db
      .select({
        position: sql<number>`${at('position')}`.mapWith(Number),
        workflowName: workflows.name,
        ...more,
        place: this.placeFields(),
      })
      .from(listed)
      .innerJoin(workflows, sql`${workflows.id} = ${at('workflowId')}`)
      .innerJoin(
        p,
        and(eq(p.id, workflows.projectId), sql`${p.organizationId} = ${at('organizationId')}`),
      )
    const joined = withRun
      ? from.innerJoin(r, and(sql`${r.id} = ${at('runId')}`, eq(r.workflowId, workflows.id)))
      : from
    const rows: Array<Row & { position: number }> = await joined
      .leftJoin(o, eq(o.id, p.organizationId))
      .leftJoin(w, and(eq(w.id, workflows.workspaceId), eq(w.projectId, p.id)))
    const answers: Array<Row | null> = refs.map(() => null)
    for (const { position, ...row } of rows) answers[position] = row as unknown as Row
    return answers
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

  /** A workflow's name and place with `more` beside them, only when it is that organization's. */
  private failureQuery(workflowId: string, organizationId: string, more: Record<string, unknown>) {
    const { workflows, p, w, o } = this.failureTables()
    return this.db
      .select({ workflowName: workflows.name, ...more, place: this.placeFields() })
      .from(workflows)
      .innerJoin(p, and(eq(p.id, workflows.projectId), eq(p.organizationId, organizationId)))
      .leftJoin(o, eq(o.id, p.organizationId))
      .leftJoin(w, and(eq(w.id, workflows.workspaceId), eq(w.projectId, p.id)))
      .where(eq(workflows.id, workflowId))
      .limit(1)
  }

  /** The tables a failure's place is read from. */
  private failureTables() {
    const workflows = this.workflowsTable
    const place = this.placeTables
    if (!workflows || !place) {
      throw new Error('RunsAdapter needs workflows and place tables for failure places')
    }
    return { workflows, p: place.projects, w: place.workspaces, o: place.organization }
  }

  /** Where a workflow sits, as a failure notice names it. */
  private placeFields() {
    const { p, w, o } = this.failureTables()
    return {
      organizationId: p.organizationId,
      orgSlug: o.slug,
      projectId: p.id,
      projectSlug: p.slug,
      projectName: p.name,
      workspaceId: w.id,
      workspaceSlug: w.slug,
      workspaceName: w.name,
    }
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
