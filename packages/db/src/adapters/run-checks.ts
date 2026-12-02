import { and, eq, inArray, isNotNull, isNull, lte, or, sql, type SQL } from 'drizzle-orm'
import type { PostponedRunChecks, RunCheckTimes } from '../types.js'
import { idList, type Dialect } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/** As the index on `check_at` spells it, or neither database would use it. */
const NOT_ENDED = sql.raw("'complete', 'errored', 'terminated'")

/**
 * Makes active runs due at `now`, from the first of their waits: something
 * happened to them that no report will tell. Built, not run.
 */
export function makeActiveRunsDue(db: AnyTable, runs: AnyTable, where: SQL, now: string) {
  return db
    .update(runs)
    .set({ checkAt: now, checkAttempts: 0 })
    .where(and(where, isNotNull(runs.checkAt), sql`${runs.status} not in (${NOT_ENDED})`))
}

/** When runs are looked at next: which are due, and moving that on. */
export class RunChecksAdapter {
  constructor(
    private db: AnyTable,
    private runs: AnyTable,
    private connections: AnyTable,
    private dialect: Dialect,
  ) {}

  private active(): SQL {
    return sql`${this.runs.status} not in (${NOT_ENDED})`
  }

  /** A time as a value inside an expression, where Postgres would take a bare parameter for text. */
  private time(iso: string): SQL {
    return this.dialect === 'pg' ? sql`${iso}::timestamp` : sql`${iso}`
  }

  /** The time of the first condition that holds. */
  private firstOf(times: [SQL, string][], otherwise: string): SQL {
    if (times.length === 0) return this.time(otherwise)
    const whens = times.map(([condition, at]) => sql`when ${condition} then ${this.time(at)}`)
    return sql`case ${sql.join(whens, sql` `)} else ${this.time(otherwise)} end`
  }

  private notOn(providers: readonly string[]): SQL | undefined {
    if (providers.length === 0) return undefined
    const c = this.connections
    return sql`not exists (select 1 from ${c} where ${c.id} = ${this.runs.connectionId} and ${inArray(c.provider, [...providers])})`
  }

  private notOf(connections: readonly string[]): SQL | undefined {
    if (connections.length === 0) return undefined
    const r = this.runs
    return or(
      isNull(r.connectionId),
      sql`${r.connectionId} not in ${idList(this.dialect, [...connections])}`,
    )
  }

  /**
   * Takes the due runs, workflows taking turns and each one's longest due
   * first (one with thousands holds up no other's), by moving each to its next time —
   * the condition is checked again as each is written, so two at once never
   * take the same run.
   */
  async claim(
    times: RunCheckTimes,
    limit: number,
    exceptProviders: readonly string[],
    exceptConnections: readonly string[] = [],
  ): Promise<string[]> {
    const r = this.runs
    const due = and(isNotNull(r.checkAt), lte(r.checkAt, times.now), this.active())
    const reported = this.firstOf(
      times.reported.map((at, n) => [sql`${r.checkAttempts} = ${sql.raw(String(n))}`, at]),
      times.reportedLater,
    )
    const other = this.firstOf(
      times.byAge.map((age) => [sql`${r.createdAt} > ${this.time(age.createdAfter)}`, age.at]),
      times.older,
    )
    const ranked = this.db
      .select({
        id: r.id,
        checkAt: r.checkAt,
        turn: sql`row_number() over (partition by ${r.workflowId} order by ${r.checkAt})`.as(
          'turn',
        ),
      })
      .from(r)
      .where(and(due, this.notOn(exceptProviders), this.notOf(exceptConnections)))
      .as('ranked')
    const rows = (await this.db
      .update(r)
      .set({
        checkAt: sql`case when ${r.reported} >= 1 then ${reported} else ${other} end`,
        checkAttempts: sql`${r.checkAttempts} + 1`,
      })
      .where(
        and(
          due,
          sql`${r.id} in ${this.db
            .select({ id: ranked.id })
            .from(ranked)
            .orderBy(ranked.turn, ranked.checkAt)
            .limit(limit)}`,
        ),
      )
      .returning({ id: r.id })) as { id: string }[]
    return rows.map((row) => row.id)
  }

  /** An account that can't be read: none of its runs for a while, and claimed looks are given back. */
  async postpone(connectionId: string, postponed: PostponedRunChecks): Promise<void> {
    const r = this.runs
    const { unread, failed, until, failedUntil } = postponed
    const isFailed = sql`${r.id} in ${idList(this.dialect, failed)}`
    const taken = sql`${r.id} in ${idList(this.dialect, [...unread, ...failed])}`
    await this.db
      .update(r)
      .set({
        checkAt: sql`case when ${isFailed} then ${this.time(failedUntil)} else ${this.time(until)} end`,
        checkAttempts: sql`case when ${taken} and ${r.checkAttempts} > 0 then ${r.checkAttempts} - 1 else ${r.checkAttempts} end`,
      })
      .where(
        and(
          eq(r.connectionId, connectionId),
          isNotNull(r.checkAt),
          this.active(),
          or(lte(r.checkAt, until), taken),
        ),
      )
  }

  /** Brings forward to `at` any of these runs that would be looked at later. */
  async bringForward(ids: string[], at: string): Promise<void> {
    const r = this.runs
    await this.db
      .update(r)
      .set({ checkAt: at })
      .where(
        and(
          sql`${r.id} in ${idList(this.dialect, ids)}`,
          isNotNull(r.checkAt),
          sql`${r.checkAt} > ${this.time(at)}`,
          this.active(),
        ),
      )
  }
}
