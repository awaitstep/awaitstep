import { eq, and, asc, sql } from 'drizzle-orm'
import type {
  RunStateWithSteps,
  RunStepExtras,
  RunStepListRow,
  RunStepShown,
  RunStepsMark,
} from '../types.js'
import { fieldOf, jsonArrayOf, readJsonArray, type Dialect } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export class RunStepsAdapter {
  constructor(
    private db: AnyTable,
    private table: AnyTable,
    private runsTable: AnyTable,
    private dialect: Dialect = 'sqlite',
  ) {}

  /** One run's steps in the list's columns and order; none when the run isn't that workflow's. */
  async listByRun(runId: string, workflowId: string): Promise<RunStepListRow[]> {
    const runs = this.runsTable
    const t = this.table
    return this.db
      .select({
        // The list's columns: a step's output and tries are read when it is selected.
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
      })
      .from(t)
      .innerJoin(runs, and(eq(runs.id, t.runId), eq(runs.workflowId, workflowId)))
      .where(eq(t.runId, runId))
      .orderBy(asc(t.startedAt), asc(t.stepIndex))
  }

  /**
   * What moves on a run's page — its record and its steps in the list's
   * columns and order — in one statement, each sent once:
   * the steps are aggregated on the run's row. Null when the run isn't that
   * workflow's.
   *
   * With `seen` (the state an earlier read answered the steps were at), the steps are left out (null) while
   * the run's tracker has delivered nothing since: only a delivery changes a run's steps, so a page that
   * asks every two seconds is sent them once per delivery.
   */
  async stateWithSteps(
    runId: string,
    workflowId: string,
    seen?: RunStepsMark,
  ): Promise<RunStateWithSteps | null> {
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
    const steps = sql`(select ${list} from ${t} where ${t.runId} = ${r.id})`
    const moved =
      seen && sql`(${r.generation} <> ${seen.generation} or ${r.stepsRev} <> ${seen.rev})`
    const rows = await this.db
      .select({
        status: r.status,
        output: r.output,
        error: r.error,
        updatedAt: r.updatedAt,
        generation: r.generation,
        stepsRev: r.stepsRev,
        steps: fieldOf(moved ? sql`case when ${moved} then ${steps} end` : steps),
      })
      .from(r)
      .where(and(eq(r.id, runId), eq(r.workflowId, workflowId)))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    const { steps: listed, generation, stepsRev, ...record } = row
    return {
      record,
      steps: listed === null || listed === undefined ? null : readJsonArray<RunStepShown>(listed),
      stepsAt: { generation: Number(generation), rev: Number(stepsRev) },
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
