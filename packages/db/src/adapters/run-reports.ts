import { aliasedTable, and, eq, exists, inArray, notExists, or, sql, type SQL } from 'drizzle-orm'
import { RUN_END_REPORTED, type RecordedRun, type ReportedRun } from '../types.js'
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

/** The runs a workflow's reports may add in a minute on one account; the reports of its recorded ones go on. */
export const NEW_REPORTED_RUNS_PER_MINUTE = 120

/** `reported` of a run its own workflow tells of. */
const REPORTED = 1

/** Runs their own workflow reported, and the keys its reports are taken under. */
export class RunReportsAdapter {
  constructor(
    private db: AnyTable,
    private t: ReportTables,
    private dialect: Dialect,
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
   * it would add a run past the workflow's limit of new ones in a minute. A
   * start has the run running. An end writes how the run ended onto one that
   * hasn't ended: it stays unconfirmed until a read of its provider agrees.
   */
  async record(run: ReportedRun): Promise<RecordedRun | null> {
    const { runs: r, keys: k, workflows: w, versions: v, projects: p, connections: c } = this.t
    const end = run.type === 'end' ? run : null
    const error = (end?.status === 'errored' && end.error) || null
    const time = (iso: string) => (this.dialect === 'pg' ? sql`${iso}::timestamp` : sql`${iso}`)
    const row = {
      ...boundFields(r, {
        id: run.id,
        workflowId: run.workflowId,
        versionNumber: run.versionNumber,
        connectionId: run.connectionId,
        instanceId: run.instanceId,
        trigger: 'direct',
        status: end?.status ?? 'running',
        error,
        reported: end ? RUN_END_REPORTED : REPORTED,
        createdAt: run.at,
        updatedAt: run.at,
      }),
      // Null once the version is deleted; its number is kept.
      versionId: sql`${v.id}`,
    }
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
    const addedLately = and(
      eq(other.trigger, 'direct'),
      sql`${other.createdAt} > ${time(aMinuteAgo)}`,
    )
    const room = or(
      notExists(others(addedLately, this.perMinute - 1)),
      exists(others(eq(other.instanceId, run.instanceId), 0)),
    )
    // Every right-hand side reads the run as it was before this report.
    const known = sql`${r.reported} >= ${REPORTED}`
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
        set: end
          ? {
              // One that had ended stays as it ended.
              reported: sql`case when ${ended} then (case when ${known} then ${r.reported} else ${REPORTED} end) else ${RUN_END_REPORTED} end`,
              status: sql`case when ${ended} then ${r.status} else ${end.status} end`,
              error: sql`case when ${ended} then ${r.error} else ${error} end`,
              updatedAt: sql`case when ${ended} then ${r.updatedAt} else ${time(run.at)} end`,
            }
          : {
              reported: sql`case when ${known} then ${r.reported} else ${REPORTED} end`,
              status: sql`case when ${r.status} = 'queued' then 'running' else ${r.status} end`,
            },
      })
      .returning({ id: r.id, status: r.status, reported: r.reported })
    const left = rows[0] as { id: string; status: string; reported: number } | undefined
    return left
      ? { id: left.id, status: left.status, endUnconfirmed: left.reported === RUN_END_REPORTED }
      : null
  }
}
