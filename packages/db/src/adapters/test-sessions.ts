import { eq, and, or, gt, lt, asc, desc, sql, aliasedTable, inArray, type SQL } from 'drizzle-orm'
import { aliasedFrom } from './json-array.js'
import type { RoleFields } from './role-fields.js'
import type {
  ExpiringTestSession,
  OwnedTestSession,
  ReserveTestSessionData,
  ReserveTestSessionLimits,
  TestSession,
  TestSessionCutoffs,
  TestSessionExpiry,
  TestSessionStatus,
  TestSessionUsage,
} from '../types.js'

// Drizzle's table types are per-dialect and do not unify, so one adapter
// serving both sqlite and postgres cannot name them; every adapter in this
// package takes its tables the same way.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

const SLOT_INDEX = 'idx_test_sessions_live_slot'

/**
 * Whether an error is the slot index rejecting a concurrent reservation — the
 * one failure that means "someone else got there first" rather than something
 * being wrong.
 *
 * Two things make this fiddly. Drizzle wraps driver errors in
 * DrizzleQueryError, so the real one is under `cause`; and sqlite reports a
 * primary-key collision with the same "UNIQUE constraint failed" wording as a
 * unique index, so the columns have to be checked too — otherwise a duplicate
 * session id reads as a lost race.
 */
function isSlotConflict(err: unknown): boolean {
  for (let current = err; current; current = (current as { cause?: unknown }).cause) {
    const candidate = current as { code?: string; message?: string; constraint?: string }
    if (candidate.code === '23505' && candidate.constraint === SLOT_INDEX) return true
    const message = candidate.message ?? ''
    if (
      candidate.code === 'SQLITE_CONSTRAINT_UNIQUE' &&
      /user_id/i.test(message) &&
      /slot/i.test(message)
    ) {
      return true
    }
  }
  return false
}

/**
 * Test sessions — disposable workers running a workflow before it is
 * deployed. A session is addressed by its own id (no workflow in the path),
 * so every read joins `workflows` to prove the caller's project owns it, and
 * every read and write is scoped to the user who started it: a session is a
 * personal, billed resource, not something a collaborator may extend or stop.
 *
 * Expiry is computed in SQL and returned as a column. The alternative —
 * reading the clocks back and comparing them in JS — depends on parsing the
 * stored timestamp format correctly on every dialect, which it repeatedly did
 * not. Nothing above this layer parses a timestamp.
 */
export class TestSessionsAdapter {
  constructor(
    private db: AnyTable,
    private table: AnyTable,
    private workflows: AnyTable,
    private roles: RoleFields,
  ) {}

  /**
   * The session's workflow is one the user may still edit where it sits:
   * starting a session takes that, so driving one does too. Losing the role,
   * or the workspace, cuts a live session off at its next request. Asked of
   * the session's own workflow (its column named with its table, so nothing
   * inside can capture it), never of every workflow there is.
   */
  private stillEditableBy(userId: string): SQL {
    const wf = aliasedTable(this.workflows, 'tsw')
    return sql`exists (select 1 from ${aliasedFrom(wf)} where ${wf.id} = ${this.table.workflowId} and ${this.roles.workflowEditable(userId, wf.workspaceId)})`
  }

  // A session that may still own a container: what the concurrency cap counts
  // and what the partial unique index covers.
  private unfinished(): SQL {
    return or(eq(this.table.status, 'running'), eq(this.table.status, 'starting'))!
  }

  // Why this session should be stopped, or null while it may keep running.
  // The single authority — live, expired and every read derive from it, so a
  // session can never be live to one query and dead to another.
  private expiryCase(cutoffs: TestSessionCutoffs): SQL<TestSessionExpiry> {
    return sql<TestSessionExpiry>`case
      when ${this.table.status} not in ('starting', 'running') then null
      when ${this.table.status} = 'starting' then
        case when ${this.table.createdAt} <= ${cutoffs.starting} then 'start-timeout' end
      when ${this.table.createdAt} <= ${cutoffs.started} then 'lifetime'
      when ${this.table.lastUsedAt} <= ${cutoffs.idle} then 'idle'
    end`
  }

  private live(cutoffs: TestSessionCutoffs): SQL {
    return and(this.unfinished(), sql`${this.expiryCase(cutoffs)} is null`)!
  }

  private expired(cutoffs: TestSessionCutoffs): SQL {
    return and(this.unfinished(), sql`${this.expiryCase(cutoffs)} is not null`)!
  }

  /**
   * Records a session as `starting` if both caps still have room. The counts
   * are subqueries of the INSERT, and the concurrency cap is additionally
   * held by a partial unique index on the claimed slot — counting alone is
   * not atomic on postgres, where neither of two racing statements sees the
   * other's uncommitted row. Null when a cap was full or the race was lost.
   *
   * The cap counts every *unfinished* session, not just the live ones: an
   * expired session that has not been stopped yet still has a container
   * running and billing. Callers reap before reserving, so a user is never
   * blocked by a session that should already be gone.
   *
   * The projected columns are positional — drizzle emits the table's full
   * column list for an INSERT … SELECT — so this list must stay in schema
   * order. The reservation tests fail loudly if it drifts.
   */
  async reserve(
    data: ReserveTestSessionData,
    limits: ReserveTestSessionLimits,
  ): Promise<TestSession | null> {
    const now = new Date().toISOString()
    const heldByUser = sql`from ${this.table}
      where ${eq(this.table.userId, data.userId)} and ${this.unfinished()}`
    // Sessions share a fixed container pool with deploys, so there is a cap
    // on all of them together: without it a handful of users holding one
    // session each can leave no room to deploy anything.
    const heldByAnyone = sql`from ${this.table} where ${this.unfinished()}`

    try {
      const rows = await this.db
        .insert(this.table)
        .select(
          sql`select ${data.id}, ${data.workflowId}, ${data.versionId ?? null},
                     ${data.userId}, ${data.runtime}, ${data.containerId},
                     null, null,
                     coalesce((select max(${this.table.slot}) ${heldByUser}), -1) + 1,
                     'starting', null, ${now}, ${now}, null,
                     ${data.files ? JSON.stringify(data.files) : null},
                     ${data.sourceHash ?? null},
                     ${data.schedules?.length ? JSON.stringify(data.schedules) : null},
                     null
              where (select count(*) ${heldByUser}) < ${limits.maxConcurrentPerUser}
                and (select count(*) ${heldByAnyone}) < ${limits.maxConcurrentTotal}
                and (select count(*) from ${this.table}
                     inner join ${this.workflows}
                       on ${eq(this.workflows.id, this.table.workflowId)}
                     where ${eq(this.workflows.projectId, limits.projectId)}
                       and ${this.table.createdAt} >= ${limits.quotaWindowStart})
                    < ${limits.maxPerWindowPerProject}`,
        )
        .returning()
      return rows[0] ?? null
    } catch (err) {
      if (isSlotConflict(err)) return null
      throw err
    }
  }

  /**
   * Publishes where the worker ended up (nothing, for a runner with no
   * process or port). Only a session still inside its
   * start timeout can activate: a slow start the reaper already wrote off
   * must not come back after the user retried, or they hold two live sessions
   * against a cap of one. Scoped to the owner so the caller needs no separate
   * ownership read.
   */
  async activate(
    id: string,
    userId: string,
    processId: string | null,
    port: number | null,
    cutoffs: TestSessionCutoffs,
  ): Promise<TestSession | null> {
    const rows = await this.db
      .update(this.table)
      .set({ processId, port, status: 'running', lastUsedAt: new Date().toISOString() })
      .where(
        and(
          eq(this.table.id, id),
          eq(this.table.userId, userId),
          eq(this.table.status, 'starting'),
          gt(this.table.createdAt, cutoffs.starting),
        ),
      )
      .returning()
    return rows[0] ?? null
  }

  /**
   * One session and whether it has expired, scoped to its owner, the caller's
   * project and — when the request is cut to one — the workflow's workspace,
   * in the same statement: a missing row, someone else's session and a
   * session elsewhere are all the same answer. The workflow is joined for
   * those checks only: none of its columns (its variables among them) is read.
   */
  async getOwned(
    id: string,
    userId: string,
    projectId: string,
    cutoffs: TestSessionCutoffs,
    workspaceId?: string,
    options: { toStop?: boolean } = {},
  ): Promise<OwnedTestSession | null> {
    const rows = await this.db
      .select({
        session: this.table,
        expiry: this.expiryCase(cutoffs),
      })
      .from(this.table)
      .innerJoin(this.workflows, eq(this.workflows.id, this.table.workflowId))
      .where(
        and(
          eq(this.table.id, id),
          eq(this.table.userId, userId),
          eq(this.workflows.projectId, projectId),
          workspaceId ? eq(this.workflows.workspaceId, workspaceId) : undefined,
          // Their own session is always theirs to stop.
          options.toStop
            ? undefined
            : this.roles.workflowEditable(userId, this.workflows.workspaceId),
        ),
      )
      .limit(1)
    return rows[0] ?? null
  }

  /**
   * The user's newest live session for a workflow, so opening the Run tab
   * re-attaches instead of starting a second container. An expired session is
   * never offered: re-attaching would reset its idle clock and keep alive a
   * container the reaper had already written off.
   */
  async getLiveForWorkflow(
    workflowId: string,
    userId: string,
    cutoffs: TestSessionCutoffs,
  ): Promise<TestSession | null> {
    const rows = await this.db
      .select()
      .from(this.table)
      .where(
        and(
          eq(this.table.workflowId, workflowId),
          eq(this.table.userId, userId),
          this.live(cutoffs),
        ),
      )
      .orderBy(desc(this.table.createdAt))
      .limit(1)
    return rows[0] ?? null
  }

  /**
   * The two numbers a refusal message needs. They cover different scopes — a
   * user's sessions anywhere, and a project's sessions inside the quota
   * window — so they are two index-covered queries issued together rather
   * than one combined scan: an OR across a join can use neither index and
   * reads the whole table. `count()` comes back as a string on postgres,
   * hence the coercion.
   */
  async usage(
    projectId: string,
    userId: string,
    quotaWindowStart: string,
  ): Promise<TestSessionUsage> {
    const [held, everywhere, created] = await Promise.all([
      this.db
        .select({ n: sql<number | string>`count(*)` })
        .from(this.table)
        .where(and(eq(this.table.userId, userId), this.unfinished())),
      this.db
        .select({ n: sql<number | string>`count(*)` })
        .from(this.table)
        .where(this.unfinished()),
      this.db
        .select({ n: sql<number | string>`count(*)` })
        .from(this.table)
        .innerJoin(this.workflows, eq(this.workflows.id, this.table.workflowId))
        .where(
          and(
            eq(this.workflows.projectId, projectId),
            sql`${this.table.createdAt} >= ${quotaWindowStart}`,
          ),
        ),
    ])
    return {
      activeForUser: Number(held[0]?.n ?? 0),
      activeEverywhere: Number(everywhere[0]?.n ?? 0),
      createdInWindow: Number(created[0]?.n ?? 0),
    }
  }

  /**
   * A use of a live session, held to its owner, the caller's project (and
   * workspace, when the request is cut to one) and their right to edit
   * there: bumps the idle clock and answers the session, in one statement.
   * Null when it is not theirs here, not running, or expired — `getOwned`
   * then says which.
   */
  async use(
    id: string,
    userId: string,
    projectId: string,
    cutoffs: TestSessionCutoffs,
    workspaceId?: string,
  ): Promise<TestSession | null> {
    const wf = aliasedTable(this.workflows, 'tuw')
    const editableHere = this.db
      .select({ id: wf.id })
      .from(wf)
      .where(
        and(
          eq(wf.projectId, projectId),
          workspaceId ? eq(wf.workspaceId, workspaceId) : undefined,
          this.roles.workflowEditable(userId, wf.workspaceId),
        ),
      )
    const rows = await this.db
      .update(this.table)
      .set({ lastUsedAt: new Date().toISOString() })
      .where(
        and(
          eq(this.table.id, id),
          eq(this.table.userId, userId),
          eq(this.table.status, 'running'),
          this.live(cutoffs),
          inArray(this.table.workflowId, editableHere),
        ),
      )
      .returning()
    return rows[0] ?? null
  }

  /**
   * Bumps the idle clock. Refused once a session is expired, so polling can
   * never keep a dead session alive — the caller treats false as "gone".
   */
  async touch(id: string, userId: string, cutoffs: TestSessionCutoffs): Promise<boolean> {
    const rows = await this.db
      .update(this.table)
      .set({ lastUsedAt: new Date().toISOString() })
      .where(
        and(
          eq(this.table.id, id),
          eq(this.table.userId, userId),
          eq(this.table.status, 'running'),
          this.live(cutoffs),
          this.stillEditableBy(userId),
        ),
      )
      .returning({ id: this.table.id })
    return rows.length > 0
  }

  /**
   * Starts (`until`, the last fire in epoch ms) or stops (`null`) a live session's
   * schedules, as a use of it. Null once the session is expired, finished,
   * not theirs, or they can no longer edit there.
   */
  async setSchedules(
    id: string,
    userId: string,
    until: number | null,
    cutoffs: TestSessionCutoffs,
  ): Promise<TestSession | null> {
    const rows = await this.db
      .update(this.table)
      .set({ schedulesUntil: until, lastUsedAt: new Date().toISOString() })
      .where(
        and(
          eq(this.table.id, id),
          eq(this.table.userId, userId),
          eq(this.table.status, 'running'),
          this.live(cutoffs),
          this.stillEditableBy(userId),
        ),
      )
      .returning()
    return rows[0] ?? null
  }

  /**
   * Marks a session finished. The status transition rides in the WHERE
   * clause, so two writers racing the same session produce one winner and the
   * loser knows it did not have to stop anything.
   */
  async markStopped(
    id: string,
    status: Extract<TestSessionStatus, 'stopped' | 'failed'>,
    options: { userId?: string; error?: string } = {},
  ): Promise<boolean> {
    const rows = await this.db
      .update(this.table)
      .set({ status, error: options.error ?? null, stoppedAt: new Date().toISOString() })
      .where(
        and(
          eq(this.table.id, id),
          // The reaper stops sessions it does not own, so the scope is
          // optional — but an empty string is a user id matching nobody, not
          // an absent one.
          ...(options.userId !== undefined ? [eq(this.table.userId, options.userId)] : []),
          this.unfinished(),
        ),
      )
      .returning({ id: this.table.id })
    return rows.length > 0
  }

  /**
   * Takes back a reservation whose start never happened: the row goes, so it
   * holds no place and counts toward no quota. Only one still starting; a
   * session that ran, or that something already ended, stays on record.
   */
  async release(id: string): Promise<boolean> {
    const rows = await this.db
      .delete(this.table)
      .where(and(eq(this.table.id, id), eq(this.table.status, 'starting')))
      .returning({ id: this.table.id })
    return rows.length > 0
  }

  /**
   * Sessions past one of their cut-offs — idle, over their lifetime, or stuck
   * starting — oldest first, each with its reason. Cut-offs come from the
   * caller's policy, so a TTL change needs no migration and no backfill.
   */
  async listExpired(
    cutoffs: TestSessionCutoffs,
    limit: number,
    userId?: string,
  ): Promise<ExpiringTestSession[]> {
    return this.db
      .select({ session: this.table, expiry: this.expiryCase(cutoffs) })
      .from(this.table)
      .where(
        and(
          this.expired(cutoffs),
          // A start reaps its own caller first: a sweep of everyone's can
          // fill its batch without reaching the session actually in the way.
          ...(userId !== undefined ? [eq(this.table.userId, userId)] : []),
        ),
      )
      .orderBy(asc(this.table.lastUsedAt))
      .limit(limit)
  }

  /** Every unfinished session for a workflow, whoever started it. */
  async listUnfinishedForWorkflow(workflowId: string): Promise<TestSession[]> {
    return this.db
      .select()
      .from(this.table)
      .where(and(eq(this.table.workflowId, workflowId), this.unfinished()))
      .orderBy(asc(this.table.createdAt))
  }

  /**
   * The user's unfinished sessions in every project, newest use first, past
   * the first `keep`. The per-user cap is at most 10, so 100 rows is all of
   * them; SQLite takes no OFFSET without a LIMIT.
   */
  async listInTheWay(userId: string, keep: number): Promise<TestSession[]> {
    return this.db
      .select()
      .from(this.table)
      .where(and(eq(this.table.userId, userId), this.unfinished()))
      .orderBy(desc(this.table.lastUsedAt), desc(this.table.createdAt))
      .limit(100)
      .offset(Math.max(0, keep))
  }

  /**
   * Writes off every unfinished session of a runtime without touching the
   * workers behind them. Used at boot: a node session's process id and port
   * refer to a process this host no longer has, and in a container those
   * numbers are reused, so acting on them would stop something else's work.
   * With `reservedBefore`, only sessions reserved before then: a later one
   * belongs to a start the new process is about to serve.
   */
  async markRuntimeAbandoned(
    runtime: TestSession['runtime'],
    error: string,
    reservedBefore?: string,
  ): Promise<TestSession[]> {
    return this.db
      .update(this.table)
      .set({ status: 'failed', error, stoppedAt: new Date().toISOString() })
      .where(
        and(
          eq(this.table.runtime, runtime),
          this.unfinished(),
          reservedBefore ? lt(this.table.createdAt, reservedBefore) : undefined,
        ),
      )
      .returning()
  }
}
