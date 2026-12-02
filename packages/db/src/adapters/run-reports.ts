import {
  aliasedTable,
  and,
  eq,
  exists,
  inArray,
  isNotNull,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { ReportedRun } from '../types.js'
import { boundFields } from './insert-where.js'
import { TERMINAL_RUN_STATUSES } from './overview-fields.js'
import type { Dialect } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

interface ReportTables {
  runs: AnyTable
  keys: AnyTable
  workflows: AnyTable
  versions: AnyTable
  projects: AnyTable
  connections: AnyTable
}

/** A workflow's active runs on one account past which a report adds no other; its recorded ones go on. */
export const REPORTED_RUNS_LIMIT = 5_000
/** The runs a workflow's reports may add in a minute on one account; the reports of its recorded ones go on. */
export const NEW_REPORTED_RUNS_PER_MINUTE = 120

/** `reported` of a run that said it started, and of one that said it is over. */
const STARTED = 1
const OVER = 2

/** Runs their own workflow reported, and the keys its reports are taken under. */
export class RunReportsAdapter {
  constructor(
    private db: AnyTable,
    private t: ReportTables,
    private dialect: Dialect,
    private limit = REPORTED_RUNS_LIMIT,
    private perMinute = NEW_REPORTED_RUNS_PER_MINUTE,
  ) {}

  /** The workflow's key on that account: the one it has, else `key`. */
  async keyFor(workflowId: string, connectionId: string, key: string): Promise<string> {
    const k = this.t.keys
    const rows = await this.db
      .insert(k)
      .values({ workflowId, connectionId, key, createdAt: new Date().toISOString() })
      .onConflictDoUpdate({
        target: [k.workflowId, k.connectionId],
        // Nothing changes; a conflict that does nothing would return no row.
        set: { key: sql`${k.key}` },
      })
      .returning({ key: k.key })
    return rows[0].key
  }

  /**
   * Records the run, or marks the one that is recorded as reported, only
   * while the report's key is the workflow's own on that account and both are
   * still that organization's. Null otherwise, with nothing written, as when
   * it would add a run past the workflow's limit of active runs, or of new
   * ones in a minute. A run says once that it is over: said again, nothing
   * of when it is looked at changes.
   */
  async record(run: ReportedRun): Promise<{ id: string; status: string } | null> {
    const { runs: r, keys: k, workflows: w, versions: v, projects: p, connections: c } = this.t
    const over = run.type === 'end'
    const row = {
      ...boundFields(r, {
        id: run.id,
        workflowId: run.workflowId,
        versionNumber: run.versionNumber,
        connectionId: run.connectionId,
        instanceId: run.instanceId,
        trigger: 'direct',
        status: 'running',
        reported: over ? OVER : STARTED,
        checkAt: run.checkAt,
        // An end is looked at from the first step of the waits, a start from the second.
        checkAttempts: over ? 0 : 1,
        createdAt: run.at,
        updatedAt: run.at,
      }),
      // Null once the version is deleted; its number is kept.
      versionId: sql`${v.id}`,
    }
    const at = this.dialect === 'pg' ? sql`${run.checkAt}::timestamp` : sql`${run.checkAt}`
    const ended = inArray(r.status, [...TERMINAL_RUN_STATUSES])
    const other = aliasedTable(r, 'other')
    const others = (condition: SQL | undefined, offset: number) =>
      this.db
        .select({ one: sql`1` })
        .from(other)
        .where(
          and(
            eq(other.workflowId, run.workflowId),
            eq(other.connectionId, run.connectionId),
            condition,
          ),
        )
        .limit(1)
        .offset(offset)
    const aMinuteAgo = new Date(Date.parse(run.at) - 60_000).toISOString()
    const since = this.dialect === 'pg' ? sql`${aMinuteAgo}::timestamp` : sql`${aMinuteAgo}`
    const addedLately = and(eq(other.trigger, 'direct'), sql`${other.createdAt} > ${since}`)
    const room = or(
      and(
        notExists(others(isNotNull(other.checkAt), this.limit - 1)),
        notExists(others(addedLately, this.perMinute - 1)),
      ),
      exists(others(eq(other.instanceId, run.instanceId), 0)),
    )
    const saidOver = sql`${r.reported} = ${OVER}`
    // What this report says was said before: when the run is looked at stays as it is.
    const known = over ? saidOver : sql`${r.reported} >= ${STARTED}`
    const rows = await this.db
      .insert(r)
      .select(
        this.db
          .select(row)
          .from(k)
          .innerJoin(w, eq(w.id, k.workflowId))
          .innerJoin(p, and(eq(p.id, w.projectId), eq(p.organizationId, run.organizationId)))
          .innerJoin(c, and(eq(c.id, k.connectionId), eq(c.organizationId, run.organizationId)))
          .leftJoin(v, and(eq(v.id, run.versionId), eq(v.workflowId, w.id)))
          .where(
            and(
              eq(k.workflowId, run.workflowId),
              eq(k.connectionId, run.connectionId),
              eq(k.key, run.key),
              room,
            ),
          ),
      )
      .onConflictDoUpdate({
        target: [r.workflowId, r.connectionId, r.instanceId],
        set: {
          reported: over ? OVER : sql`case when ${saidOver} then ${r.reported} else ${STARTED} end`,
          status: sql`case when ${r.status} = 'queued' then 'running' else ${r.status} end`,
          checkAt: sql`case when ${ended} then null when ${known} then ${r.checkAt} else ${at} end`,
          checkAttempts: sql`case when ${known} then ${r.checkAttempts} else ${over ? 0 : 1} end`,
        },
      })
      .returning({ id: r.id, status: r.status })
    return (rows[0] as { id: string; status: string } | undefined) ?? null
  }
}
