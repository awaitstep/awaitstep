import { eq, and, asc, or, sql } from 'drizzle-orm'
import {
  RUN_END_REPORTED,
  type RunStateWithSteps,
  type RunStepExtras,
  type RunStepShown,
  type RunStepsResult,
  type UpsertRunStepData,
} from '../types.js'
import { fieldOf, jsonArrayOf, readJsonArray, type Dialect } from './json-array.js'
import { atomically } from './atomic.js'
import { chunked, rowsPerInsert } from './statement-params.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export class RunStepsAdapter {
  constructor(
    private db: AnyTable,
    private table: AnyTable,
    private runsTable: AnyTable,
    private dialect: Dialect = 'sqlite',
  ) {}

  /**
   * Converging upsert on the (runId, stepName, kind, stepIndex) identity:
   * repeated sync ticks update status/attempts/timing in place instead of
   * duplicating rows. The stored id and createdAt survive conflicts.
   */
  async upsertMany(runId: string, steps: UpsertRunStepData[]): Promise<void> {
    if (steps.length === 0) return
    const now = new Date().toISOString()
    const rows = steps.map((s) => ({
      id: s.id,
      runId,
      nodeId: s.nodeId ?? null,
      stepName: s.stepName,
      kind: s.kind,
      stepIndex: s.stepIndex,
      status: s.status,
      attemptCount: s.attemptCount,
      error: s.error ?? null,
      startedAt: s.startedAt ?? null,
      endedAt: s.endedAt ?? null,
      output: s.output ?? null,
      outputTruncated: s.outputTruncated ? 1 : 0,
      attempts: s.attempts ?? null,
      createdAt: now,
      updatedAt: now,
    }))
    // A few rows per statement (D1 binds at most 100 parameters), as one unit.
    await atomically(this.db, (tx) =>
      chunked(rows, rowsPerInsert(this.table)).map((some) =>
        tx
          .insert(this.table)
          .values(some)
          .onConflictDoUpdate({
            target: [this.table.runId, this.table.stepName, this.table.kind, this.table.stepIndex],
            set: {
              nodeId: sql`excluded.node_id`,
              status: sql`excluded.status`,
              attemptCount: sql`excluded.attempt_count`,
              error: sql`excluded.error`,
              startedAt: sql`excluded.started_at`,
              endedAt: sql`excluded.ended_at`,
              output: sql`excluded.output`,
              outputTruncated: sql`excluded.output_truncated`,
              attempts: sql`excluded.attempts`,
              updatedAt: sql`excluded.updated_at`,
            },
            // A step that says what it said before is not written again, nor one a later read already has further on.
            setWhere: and(this.moved(), this.notBehind()),
          }),
      ),
    )
  }

  /**
   * A read that started before another may finish after it: its copy of a
   * step must not take the step back. A step ends once (complete or errored)
   * and its attempts only grow.
   */
  private notBehind() {
    const t = this.table
    return and(
      sql`${t.attemptCount} <= excluded.attempt_count`,
      or(
        sql`${t.status} not in ('complete', 'errored')`,
        sql`excluded.status in ('complete', 'errored')`,
      ),
    )
  }

  private moved() {
    const t = this.table
    const said: [AnyTable, string][] = [
      [t.nodeId, 'node_id'],
      [t.status, 'status'],
      [t.attemptCount, 'attempt_count'],
      [t.error, 'error'],
      [t.startedAt, 'started_at'],
      [t.endedAt, 'ended_at'],
      [t.output, 'output'],
      [t.outputTruncated, 'output_truncated'],
      [t.attempts, 'attempts'],
    ]
    return or(
      ...said.map(
        ([column, name]) => sql`${column} is distinct from ${sql.raw(`excluded.${name}`)}`,
      ),
    )
  }

  /**
   * Steps for one run, ownership-checked in the same query: the run is read
   * by its id and workflowId with its steps LEFT JOINed onto it, so a run of
   * another workflow reads as empty, and a run with no steps yet still says
   * whether its end is confirmed.
   */
  async listByRun(runId: string, workflowId: string): Promise<RunStepsResult> {
    const runs = this.runsTable
    const t = this.table
    const rows = await this.db
      .select({
        reported: runs.reported,
        // The list's columns: a step's output and tries are read when it is selected.
        step: {
          id: t.id,
          runId: t.runId,
          nodeId: t.nodeId,
          stepName: t.stepName,
          kind: t.kind,
          stepIndex: t.stepIndex,
          status: t.status,
          attemptCount: t.attemptCount,
          error: t.error,
          startedAt: t.startedAt,
          endedAt: t.endedAt,
          createdAt: t.createdAt,
          updatedAt: t.updatedAt,
        },
      })
      .from(runs)
      .leftJoin(t, eq(t.runId, runs.id))
      .where(and(eq(runs.id, runId), eq(runs.workflowId, workflowId)))
      .orderBy(asc(t.startedAt), asc(t.stepIndex))
    const first = rows[0]
    return {
      // A run with no steps is one row, its step columns all null.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      steps: rows.flatMap((r: any) => (r.step?.id ? [r.step] : [])),
      endUnconfirmed: first?.reported === RUN_END_REPORTED,
    }
  }

  /**
   * What moves on a run's page — its record and its steps in the list's
   * columns and order — in one statement, each sent once:
   * the steps are aggregated on the run's row. Null when the run isn't that
   * workflow's.
   */
  async stateWithSteps(runId: string, workflowId: string): Promise<RunStateWithSteps | null> {
    const r = this.runsTable
    const t = this.table
    const list = jsonArrayOf(
      this.dialect,
      {
        id: t.id,
        nodeId: t.nodeId,
        stepName: t.stepName,
        kind: t.kind,
        stepIndex: t.stepIndex,
        status: t.status,
        attemptCount: t.attemptCount,
        error: t.error,
        startedAt: t.startedAt,
        endedAt: t.endedAt,
      },
      sql`${t.startedAt}, ${t.stepIndex}`,
    )
    const rows = await this.db
      .select({
        status: r.status,
        output: r.output,
        error: r.error,
        updatedAt: r.updatedAt,
        reported: r.reported,
        steps: fieldOf(sql`(select ${list} from ${t} where ${t.runId} = ${r.id})`),
      })
      .from(r)
      .where(and(eq(r.id, runId), eq(r.workflowId, workflowId)))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    const { steps, reported, ...record } = row
    return {
      record,
      steps: readJsonArray<RunStepShown>(steps),
      endUnconfirmed: reported === RUN_END_REPORTED,
    }
  }

  /** One step's output and tries — only when the step is that run's and the run that workflow's. */
  async getExtras(
    stepId: string,
    runId: string,
    workflowId: string,
  ): Promise<RunStepExtras | null> {
    const t = this.table
    const runs = this.runsTable
    const rows = await this.db
      .select({ output: t.output, outputTruncated: t.outputTruncated, attempts: t.attempts })
      .from(t)
      .innerJoin(runs, eq(t.runId, runs.id))
      .where(and(eq(t.id, stepId), eq(t.runId, runId), eq(runs.workflowId, workflowId)))
      .limit(1)
    const row = rows[0] as
      { output: string | null; outputTruncated: unknown; attempts: string | null } | undefined
    if (!row) return null
    return {
      output: row.output,
      outputTruncated: row.outputTruncated === 1 || row.outputTruncated === true,
      attempts: row.attempts,
    }
  }
}
