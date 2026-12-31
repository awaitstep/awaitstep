import {
  aliasedTable,
  and,
  desc,
  eq,
  exists,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  gte,
  lt,
  lte,
  ne,
  notExists,
  or,
  sql,
  type Column,
  type SQL,
} from 'drizzle-orm'
import type {
  CallReportOutcome,
  CallReportRecord,
  RunDeliveryOutcome,
  RunDeliveryRecord,
} from '../types.js'
import { atomicallyReturning } from './atomic.js'
import { boundFields } from './insert-where.js'
import type { Dialect } from './json-array.js'
import { IN_FLIGHT_DEPLOYMENT_STATUSES, STALE_DEPLOY_MS } from '../deployment-status.js'
import { TERMINAL_RUN_STATUSES } from './overview-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

interface DeliveryTables {
  runs: AnyTable
  steps: AnyTable
  keys: AnyTable
  workflows: AnyTable
  versions: AnyTable
  projects: AnyTable
  connections: AnyTable
  deployments: AnyTable
}

/** What says whose a delivery or a call report is, and which deploy's. */
type Keyed = Pick<
  RunDeliveryRecord,
  'organizationId' | 'workflowId' | 'connectionId' | 'key' | 'versionId'
> & {
  /** A function's report of a call, which only a function's key vouches for. */
  ofCall?: true
}

/** How the runs a function reports of itself were started: the ones its reports are limited by. */
const REPORTED_CALL_TRIGGERS = ['direct', 'schedule', 'workflow']

interface RunBefore {
  runId: string | null
  status: string | null
}

interface RunAfter {
  id: string
  status: string
  runRev: number
  generation: number
}

/**
 * Runs as their own trackers deliver them. A delivery is the tracker's state of a run and of the steps that
 * changed, sent again until it is acknowledged, so every write here is guarded by the tracker's revisions:
 * the same delivery twice, or two of them out of order, leave what the newest one said.
 */
/** The runs a workflow's deliveries may add in a minute on one account; those of its recorded ones go on. */
export const NEW_REPORTED_RUNS_PER_MINUTE = 120

/** How long after a control button a "paused" from the tracker is put down to the platform not having caught up. */
export const CONTROL_SETTLE_MS = 5_000

export class RunDeliveriesAdapter {
  constructor(
    private db: AnyTable,
    private t: DeliveryTables,
    private dialect: Dialect,
    private perMinute = NEW_REPORTED_RUNS_PER_MINUTE,
  ) {}

  /**
   * The delivery's key is that of a deploy of the workflow still on its way to that account, or the one the
   * workflow's row names there and went live. A deploy's key is its own id: no secret (the token is this
   * API's signature over it), only what says which deploy a token was made for. So a deploy that failed or
   * was cancelled reports no more, whichever row its key is in, and neither does one a later deploy replaced.
   *
   * A key vouches only for what its kind of deploy sends: a function's for its calls, a workflow's for its
   * runs. A function's code holds its deploy's token, and with it could otherwise deliver a run over a
   * call the app recorded; a workflow's could report calls that never were.
   */
  private keyHolds(d: Keyed): SQL {
    const { keys: k, deployments, workflows: w } = this.t
    // No key to hold: the delivery is from the app's own runtime. `fromKey` has checked whose it is.
    if (d.key === null) return eq(w.id, d.workflowId)
    const key = d.key
    const own = aliasedTable(deployments, 'kd')
    const keyed = aliasedTable(w, 'kw')
    const ofItsKind = this.db
      .select({ one: sql`1` })
      .from(keyed)
      .where(
        and(
          eq(keyed.id, k.workflowId),
          d.ofCall ? eq(keyed.kind, 'script') : ne(keyed.kind, 'script'),
        ),
      )
    const itsDeploy = (...more: SQL[]) =>
      this.db
        .select({ one: sql`1` })
        .from(own)
        .where(and(eq(own.id, key), ...more))
    // On its way, and not left so by a server that stopped: past the time a deploy takes its row is one
    // that was interrupted, as everywhere else, and what it uploaded reports no more.
    const onItsWay = itsDeploy(
      eq(own.workflowId, k.workflowId),
      eq(own.connectionId, k.connectionId),
      inArray(own.status, [...IN_FLIGHT_DEPLOYMENT_STATUSES]),
      gte(own.startedAt, new Date(Date.now() - STALE_DEPLOY_MS).toISOString()),
    )
    return and(
      eq(k.workflowId, d.workflowId),
      eq(k.connectionId, d.connectionId),
      exists(ofItsKind),
      or(exists(onItsWay), and(eq(k.key, key), notExists(itsDeploy(ne(own.status, 'success'))))),
    )!
  }

  /**
   * `keys` joined to what makes a key hold: the workflow's project and the account, both the organization's.
   * A delivery with no key starts from the workflow itself, held to the same two.
   */
  private fromKey(query: AnyTable, d: Keyed): AnyTable {
    const { keys: k, workflows: w, projects: p, connections: c } = this.t
    if (d.key === null) {
      return query
        .from(w)
        .innerJoin(p, and(eq(p.id, w.projectId), eq(p.organizationId, d.organizationId)))
        .innerJoin(c, and(eq(c.id, d.connectionId), eq(c.organizationId, d.organizationId)))
    }
    return query
      .from(k)
      .innerJoin(w, eq(w.id, k.workflowId))
      .innerJoin(p, and(eq(p.id, w.projectId), eq(p.organizationId, d.organizationId)))
      .innerJoin(c, and(eq(c.id, k.connectionId), eq(c.organizationId, d.organizationId)))
  }

  private time(iso: string): SQL {
    return this.dialect === 'pg' ? sql`${iso}::timestamp` : sql`${iso}`
  }

  /** The run the delivery is of, joined to what vouches for it: no row unless that holds. */
  private ofRun(d: Keyed & { instanceId: string }, ...more: (SQL | undefined)[]): SQL {
    const { runs: r, keys: k, workflows: w, connections: c } = this.t
    // Whose run: the key's workflow and account or, with no key, the rows `fromKey` started from.
    const of = d.key === null ? { workflowId: w.id, connectionId: c.id } : k
    return and(
      eq(r.workflowId, of.workflowId),
      eq(r.connectionId, of.connectionId),
      eq(r.instanceId, d.instanceId),
      ...more,
    )!
  }

  /**
   * Takes a delivery, in one round trip: every statement checks the key itself, so nothing is written unless
   * it holds. A run the app has not heard of is added, unless that would be one more than its workflow may
   * add in a minute. One it has is moved on only by what is newer than what is stored, and only by the
   * tracker the run is on: an earlier tracker's steps are not kept.
   *
   * A delivery with no key (`key: null`, from the app's own runtime) has no key to check: every statement
   * checks that the workflow and the account are the organization's, and it adds no run at all.
   *
   * A key that does not hold is told apart from one that never will again (`gone`): the tracker of a run
   * whose workflow was deleted would otherwise send the same delivery for as long as it is kept.
   */
  async record(d: RunDeliveryRecord): Promise<RunDeliveryOutcome> {
    const keyed = d.key !== null
    // The run's own statement is found by its place from the end: what precedes it varies.
    const afterRun = (tx: AnyTable) =>
      d.steps.length > 0 ? [this.stepsUpsert(tx, d), this.stepsRecount(tx, d)] : []
    const results = await atomicallyReturning<unknown>(this.db, (tx) => [
      this.runBefore(tx, d),
      ...(keyed ? [this.stillThere(tx, d)] : []),
      ...this.stepsOfEarlierTracker(tx, d),
      this.runUpsert(tx, d),
      ...afterRun(tx),
    ])
    const before = results[0]?.[0] as RunBefore | undefined
    if (!before) return { taken: false, why: keyed && !results[1]?.length ? 'gone' : 'key' }
    const upsertAt = results.length - 1 - (d.steps.length > 0 ? 2 : 0)
    const run = results[upsertAt]?.[0] as RunAfter | undefined
    // Not added: the workflow has added its minute's worth, or the delivery is one that adds no run. (For a
    // run that was there, the key went since.)
    if (!run) {
      if (before.runId !== null) return { taken: false, why: 'key' }
      return { taken: false, why: d.key === null ? 'unrecorded' : 'cap' }
    }
    // An earlier tracker of a run that has a later one, still sending: taken, so it stops, and not kept.
    const applied = run.runRev === d.runRev && run.generation === d.generation
    return {
      taken: true,
      runId: run.id,
      becameErrored: applied && run.status === 'errored' && before.status !== 'errored',
    }
  }

  /**
   * Takes a function's report of one call, in one round trip: added as a run while its key holds and the
   * function's reports have room left this minute, unless one is there under that instance id (the same
   * report sent again), which stands as it is. The room is counted by when reports were taken. It bounds
   * what a function adds, and is no exact count: reports taken at the same moment each see the room the
   * others have yet to use, so a few more than the limit can be added (seen on Postgres, never by more
   * than were in flight together), as with the runs a workflow's deliveries add.
   */
  async recordCall(c: CallReportRecord): Promise<CallReportOutcome> {
    const { runs: r, versions: v } = this.t
    const d = { ...c, instanceId: c.run.instanceId, ofCall: true as const }
    const other = aliasedTable(r, 'other')
    const aMinuteAgo = new Date(Date.parse(c.at) - 60_000).toISOString()
    const addedLately = this.db
      .select({ one: sql`1` })
      .from(other)
      .where(
        and(
          eq(other.workflowId, c.workflowId),
          eq(other.connectionId, c.connectionId),
          inArray(other.trigger, REPORTED_CALL_TRIGGERS),
          sql`${other.createdAt} > ${this.time(aMinuteAgo)}`,
        ),
      )
      .limit(1)
      .offset(this.perMinute - 1)
    // Every list reads how long a run took as its last update less its start, so that span is the call's
    // own time, counted on from when the report was taken; none where it was not measured.
    const lastUpdate = new Date(Date.parse(c.at) + (c.run.durationMs ?? 0)).toISOString()
    const row = {
      ...boundFields(r, {
        ...c.run,
        createdAt: c.at,
        updatedAt: lastUpdate,
        workflowId: c.workflowId,
        versionNumber: c.versionNumber,
        connectionId: c.connectionId,
        stepsSaid: 0,
        stepNamesSaid: 0,
        stepOutputsSaid: 0,
        stepDetailsSaid: 0,
      }),
      // Null once the version is deleted; its number is kept.
      versionId: sql`${v.id}`,
    }
    const results = await atomicallyReturning<unknown>(this.db, (tx) => [
      this.runBefore(tx, d),
      this.stillThere(tx, d),
      this.fromKeyInsert(tx, row, d, notExists(addedLately))
        .onConflictDoNothing()
        .returning({ id: r.id }),
    ])
    const before = results[0]?.[0] as RunBefore | undefined
    if (!before) return { taken: false, why: results[1]?.length ? 'key' : 'gone' }
    if (before.runId !== null) return { taken: true, runId: before.runId, added: false }
    const added = results[2]?.[0] as { id: string } | undefined
    return added ? { taken: true, runId: added.id, added: true } : { taken: false, why: 'cap' }
  }

  /** One row while the delivery's workflow and account both still exist, whoever's they are now. */
  private stillThere(tx: AnyTable, d: Keyed) {
    const { workflows: w, connections: c } = this.t
    return tx
      .select({ id: w.id })
      .from(w)
      .innerJoin(c, eq(c.id, d.connectionId))
      .where(eq(w.id, d.workflowId))
      .limit(1)
  }

  /** The run as it is before the delivery, read in the delivery's own unit: one row while the key holds. */
  private runBefore(tx: AnyTable, d: Keyed & { instanceId: string }) {
    const { runs: r } = this.t
    return this.fromKey(tx.select({ runId: r.id, status: r.status }), d)
      .leftJoin(r, this.ofRun(d))
      .where(this.keyHolds(d))
      .limit(1)
  }

  /**
   * What is left of the run's steps from before this delivery's tracker. Another instance under the same id
   * is another run, known by a later creation time on the platform than the one stored: its steps go, and
   * only then (a tracker's own count of itself replaces nothing). The same instance under a new tracker (the
   * old one had expired) keeps its steps and counts their revisions from the start again. Both read the run
   * before it is moved on, and neither matches a run no tracker has reported. With the steps of another
   * instance goes what said which run it was (`anotherRunTakesOver`), in a statement after theirs.
   */
  private stepsOfEarlierTracker(tx: AnyTable, d: RunDeliveryRecord) {
    const { runs: r, steps: s } = this.t
    const runs = (...conditions: (SQL | undefined)[]) =>
      this.fromKey(tx.select({ id: r.id }), d)
        .innerJoin(r, this.ofRun(d, gt(r.generation, 0), ...conditions))
        .where(this.keyHolds(d))
    const earlier = lt(r.generation, d.generation)
    // A tracker that has not seen the run's code run does not know which instance it is.
    const known = d.instanceAt !== 0
    const another = and(gt(r.instanceAt, 0), lt(r.instanceAt, d.instanceAt))
    return [
      tx
        .update(s)
        .set({ rev: 0 })
        .where(
          inArray(
            s.runId,
            runs(
              earlier,
              known ? or(eq(r.instanceAt, 0), gte(r.instanceAt, d.instanceAt)) : undefined,
            ),
          ),
        )
        .returning({ id: s.id }),
      ...(known
        ? [
            tx
              .delete(s)
              .where(inArray(s.runId, runs(lte(r.generation, d.generation), another)))
              .returning({ id: s.id }),
            this.anotherRunTakesOver(tx, d, runs(lte(r.generation, d.generation), another)),
          ]
        : []),
    ]
  }

  /**
   * Another instance under an id a tracker has reported before is another run, known by a later creation
   * time on the platform: it is its own version's, began when it was first heard of, and what the earlier
   * one was started with is not its. Written here, before the run is moved on, and not by `runUpsert`:
   * a statement rewrites the index of every column it names, changed or not, and these columns carry
   * three of the run's indexes. Named there they cost every delivery of every run three written rows.
   */
  private anotherRunTakesOver(tx: AnyTable, d: RunDeliveryRecord, earlierInstance: AnyTable) {
    const { runs: r, versions: v } = this.t
    return tx
      .update(r)
      .set({
        // Null once the version is deleted; its number is kept.
        versionId: sql`(select ${v.id} from ${v} where ${v.id} = ${d.versionId} and ${v.workflowId} = ${r.workflowId})`,
        versionNumber: d.versionNumber,
        createdAt: d.at,
        trigger: 'direct',
        params: null,
        contentType: null,
      })
      .where(inArray(r.id, earlierInstance))
      .returning({ id: r.id })
  }

  /**
   * The run, added or moved on, in one statement that also checks the key and, for a run to add, the room
   * left this minute. Every right-hand side reads the run as it was before this statement: as before the
   * delivery, but for its version, start and trigger where another instance has just taken it over
   * (`anotherRunTakesOver`), of which only the start is read here (`updatedAt`).
   */
  private runUpsert(tx: AnyTable, d: RunDeliveryRecord) {
    const { runs: r, versions: v } = this.t
    const totals = stepTotals(d)
    const row = {
      ...boundFields(r, {
        id: d.id,
        workflowId: d.workflowId,
        versionNumber: d.versionNumber,
        connectionId: d.connectionId,
        instanceId: d.instanceId,
        trigger: 'direct',
        status: d.status,
        output: d.output,
        error: d.error,
        generation: d.generation,
        instanceAt: d.instanceAt,
        runRev: d.runRev,
        stepsRev: d.rev,
        stepsSaid: totals.steps,
        stepNamesSaid: totals.names,
        stepOutputsSaid: totals.outputs,
        stepDetailsSaid: totals.details,
        statusAt: d.statusAt,
        controlAt: 0,
        heardAt: d.heardAt,
        startedAt: d.startedAt,
        endedAt: d.endedAt,
        endedBy: d.endedBy,
        createdAt: d.at,
        updatedAt: d.at,
      }),
      // Null once the version is deleted; its number is kept.
      versionId: sql`${v.id}`,
    }
    const other = aliasedTable(r, 'other')
    const others = (condition: SQL | undefined, offset: number) =>
      tx
        .select({ one: sql`1` })
        .from(other)
        .where(
          and(
            eq(other.workflowId, d.workflowId),
            eq(other.connectionId, d.connectionId),
            condition,
          ),
        )
        .limit(1)
        .offset(offset)
    const aMinuteAgo = new Date(Date.parse(d.at) - 60_000).toISOString()
    const addedLately = and(
      eq(other.trigger, 'direct'),
      sql`${other.createdAt} > ${this.time(aMinuteAgo)}`,
    )
    const there = exists(others(eq(other.instanceId, d.instanceId), 0))
    // The app's own runtime records every run it starts: its delivery moves that run on and adds none.
    const room =
      d.key === null ? there : or(notExists(others(addedLately, this.perMinute - 1)), there)

    // What the delivery says is read from the row it would have inserted (`excluded`), so the statement binds
    // each value once. A later tracker's revisions count from the start; an earlier one's change nothing.
    const said = (name: string) => sql.raw(`excluded.${name}`)
    const later = sql`excluded.generation > ${r.generation}`
    const current = sql`excluded.generation >= ${r.generation}`
    const storedRev = sql`(case when ${later} then 0 else ${r.runRev} end)`
    // A status from before a button was pressed does not undo the press, unless it says what the press did.
    // An end always stands: the tracker gives one once and is not asked again, and the two clocks differ.
    const ended = sql.raw(TERMINAL_RUN_STATUSES.map((status) => `'${status}'`).join(', '))
    // Just after a press the platform may still answer as it did before it: a real account went on saying
    // "paused" for a few tenths of a second after it took a resume, and may as well say "running" after it
    // took a pause. For a few seconds an answer on the other side of the press (paused against going) is not
    // taken, whichever way the press went: the stored status is the press's own until then, since nothing
    // that contradicts it gets in. The tracker says it again the next time it asks, if it is still so.
    const settling = sql`((excluded.status = 'paused') <> (${r.status} = 'paused') and excluded.status_at < ${r.controlAt} + ${sql.raw(String(CONTROL_SETTLE_MS))})`
    const statusStands = sql`((excluded.status_at >= ${r.controlAt} and not ${settling}) or ${r.status} = excluded.status or excluded.status in (${ended}))`
    const newer = sql`(${current} and excluded.run_rev > ${storedRev} and ${statusStands})`
    // The same state of the run in two parts: the part after the first leaves the output and error out, and
    // the two may land in either order.
    const samePart = sql`(${current} and excluded.run_rev = ${storedRev})`
    const moved = (column: AnyTable, name: string) =>
      sql`case when ${newer} then ${said(name)} else ${column} end`
    const fills = (column: AnyTable, name: string) =>
      sql`(${samePart} and ${column} is null and ${said(name)} is not null)`
    const filled = (column: AnyTable, name: string) =>
      sql`case when ${newer} or ${fills(column, name)} then ${said(name)} else ${column} end`
    // A paused run's last update is when it was paused, which its page measures it to: the tracker saying
    // so again, as it does after the button was pressed, does not move it.
    const stillPaused = sql`(not ${later} and ${r.status} = 'paused' and excluded.status = 'paused')`
    // Every list and page reads how long a run took as its last update less its start, so an end is stamped
    // with when it was, however late it is told: after an outage that can be hours. Never later than now,
    // nor before the run's start: the two clocks differ.
    const endedMs = d.endedAt === null ? 0 : Date.parse(d.endedAt)
    const endedAt = this.time(new Date(Math.min(endedMs, Date.parse(d.at))).toISOString())
    const updated =
      endedMs > 0
        ? sql`(case when ${r.createdAt} > ${endedAt} then ${r.createdAt} else ${endedAt} end)`
        : sql`excluded.updated_at`
    const changes = sql`(${newer} or ${fills(r.output, 'output')} or ${fills(r.error, 'error')})`
    // Null (a run from before these were kept) stays null. Past `SAID_KNOWN_BELOW` it is no longer added
    // to, and no longer believed: an integer column has an end. The steps statement must never write for
    // a delivery this one did not count: both check the key, and a key only ever stops holding between
    // them (which leaves the figure high), never starts.
    const alsoSaid = (column: AnyTable, name: string) =>
      sql`case when ${current} and ${column} < ${sql.raw(String(SAID_KNOWN_BELOW))} then ${column} + ${said(name)} else ${column} end`

    return this.fromKeyInsert(tx, row, d, room)
      .onConflictDoUpdate({
        target: [r.workflowId, r.connectionId, r.instanceId],
        // What says which run this is (its version, when it began, how it was started) is not named
        // here: `anotherRunTakesOver` writes it, for the one delivery in which it changes.
        set: {
          generation: sql`case when ${later} then excluded.generation else ${r.generation} end`,
          // The platform's creation time of the instance, once its code has run: kept until a tracker
          // knows another, so a later instance is told from this one.
          instanceAt: sql`case when excluded.instance_at <> 0 and ${current} then excluded.instance_at else ${r.instanceAt} end`,
          runRev: moved(r.runRev, 'run_rev'),
          // A later tracker counts from the start; of one tracker's deliveries the furthest stands.
          stepsRev: sql`case when ${later} or (${current} and excluded.steps_rev > ${r.stepsRev}) then excluded.steps_rev else ${r.stepsRev} end`,
          // Added to whenever this delivery's steps may be written (`current`: the steps statement writes
          // only into the run as this tracker has it), so each stays at least what the steps hold. Never
          // taken from: steps that go (another run under the id) leave it high, which only costs a read.
          stepsSaid: alsoSaid(r.stepsSaid, 'steps_said'),
          stepNamesSaid: alsoSaid(r.stepNamesSaid, 'step_names_said'),
          stepOutputsSaid: alsoSaid(r.stepOutputsSaid, 'step_outputs_said'),
          stepDetailsSaid: alsoSaid(r.stepDetailsSaid, 'step_details_said'),
          status: moved(r.status, 'status'),
          statusAt: moved(r.statusAt, 'status_at'),
          startedAt: moved(r.startedAt, 'started_at'),
          endedAt: moved(r.endedAt, 'ended_at'),
          endedBy: moved(r.endedBy, 'ended_by'),
          output: filled(r.output, 'output'),
          error: filled(r.error, 'error'),
          heardAt: sql`case when ${current} and (${r.heardAt} is null or ${r.heardAt} < excluded.heard_at) then excluded.heard_at else ${r.heardAt} end`,
          updatedAt: sql`case when ${changes} and not ${stillPaused} then ${updated} else ${r.updatedAt} end`,
        },
      })
      .returning({ id: r.id, status: r.status, runRev: r.runRev, generation: r.generation })
  }

  private fromKeyInsert(tx: AnyTable, row: Record<string, SQL>, d: Keyed, room: SQL | undefined) {
    const { runs: r, versions: v, workflows: w } = this.t
    return tx.insert(r).select(
      this.fromKey(tx.select(row), d)
        .leftJoin(v, and(eq(v.id, d.versionId), eq(v.workflowId, w.id)))
        .where(and(this.keyHolds(d), room)),
    )
  }

  /**
   * The delivery's steps, in one statement whatever their number: the rows travel as one JSON value, and
   * are written only into the run as this delivery's tracker has it, while the key holds. A step is written
   * when its revision is newer than the one stored. An output belongs to the end it came with: the tracker
   * sends it once and drops it, so a later delivery of the same end carries none, and the two may land in
   * either order. What a run keeps is bounded whatever a tracker sends: its steps to a number, its outputs
   * to a room (past it one is cut, and flagged), its errors and tries to another.
   */
  private stepsUpsert(tx: AnyTable, d: RunDeliveryRecord) {
    const { steps: s, runs: r } = this.t
    const pg = this.dialect === 'pg'
    const json = stepRowsJson(d)
    const rows = pg
      ? sql`jsonb_array_elements(${json}::jsonb) as j(value)`
      : sql`json_each(${json}) as j`
    const said = (key: string, column?: Column) =>
      pg
        ? sql.raw(
            !column || column.dataType === 'number'
              ? `(j.value->>'${key}')::integer`
              : `(j.value->>'${key}')`,
          )
        : sql.raw(`json_extract(j.value, '$.${key}')`)
    // What the run has stored already, each read only when the delivery carries something it is held to.
    const sum = (of: SQL) =>
      sql`(select cast(coalesce(sum(${of}), 0) as integer) from ${s} where ${s.runId} = ${r.id})`
    const outputs = d.steps.some((step) => step.output !== null)
    const details = d.steps.some((step) => step.error !== null || step.attempts !== null)
    // Reading them cost a run's every step on its every delivery: a long loop read its steps as many
    // times over as it had deliveries. The run row says what all its deliveries have carried, this one
    // included (`runUpsert` ran first), which is never less than what is stored. While that is within
    // the limit every row here fits, and what was said before this delivery stands in for what is
    // stored: the checks below come out as they would on the true figure, and the steps are not read.
    // Past the limit, or on a run from before these were kept, they are read as before; `stepsRecount`
    // then puts the figure back to what is stored, since a step delivered twice is said twice.
    const totals = stepTotals(d)
    const stored = (column: AnyTable, limit: number, delivered: number, read: SQL) =>
      sql`case when ${column} < ${sql.raw(String(SAID_KNOWN_BELOW))} and ${column} <= ${limit} then ${column} - ${delivered} else ${read} end`
    const held = this.fromKey(
      tx.select({
        id: r.id,
        steps: stored(
          r.stepsSaid,
          d.stepsLimit,
          totals.steps,
          sql`(select count(*) from ${s} where ${s.runId} = ${r.id})`,
        ).as('steps'),
        names: stored(
          r.stepNamesSaid,
          d.namesLimit,
          totals.names,
          sum(sql`length(${s.stepName})`),
        ).as('names'),
        outputs: (outputs
          ? stored(r.stepOutputsSaid, d.outputsLimit, totals.outputs, sum(sql`length(${s.output})`))
          : sql`0`
        ).as('outputs'),
        details: (details
          ? stored(
              r.stepDetailsSaid,
              d.detailsLimit,
              totals.details,
              sum(sql`coalesce(length(${s.error}), 0) + coalesce(length(${s.attempts}), 0)`),
            )
          : sql`0`
        ).as('details'),
      }),
      d,
    )
      .innerJoin(r, this.ofRun(d, eq(r.generation, d.generation)))
      .where(this.keyHolds(d))
      .as('held')
    // The characters of output the run can still take when this row's turn comes.
    const room = sql`(${d.outputsLimit} - "held"."outputs" - ${said('before')})`
    const out = said('output', s.output)
    // Errors and tries have a room of their own: a step past it keeps neither.
    const error = said('error', s.error)
    const tries = said('attempts', s.attempts)
    const detailFits = sql`(coalesce(length(${error}), 0) + coalesce(length(${tries}), 0) <= ${d.detailsLimit} - "held"."details" - ${said('detailBefore')})`
    // A run keeps no more steps than its limit: a row past it is written only if the step is there already.
    // A row counts by its place in its delivery, as if every row before it were new: near the limit a run
    // may stop a delivery's length short of it, and never goes over.
    const other = aliasedTable(s, 'kept')
    const within = or(
      and(
        sql`"held"."steps" + ${said('place')} <= ${d.stepsLimit}`,
        // Its name is kept whole or the step not at all: names have a room of their own, counted the same way.
        sql`"held"."names" + ${said('namesThrough')} <= ${d.namesLimit}`,
      ),
      exists(
        tx
          .select({ one: sql`1` })
          .from(other)
          .where(
            and(
              sql`${other.runId} = "held"."id"`,
              sql`${other.stepName} = ${said('stepName', s.stepName)}`,
              sql`${other.kind} = ${said('kind', s.kind)}`,
              sql`${other.stepIndex} = ${said('stepIndex', s.stepIndex)}`,
            ),
          ),
      ),
    )
    const columns = Object.entries(getTableColumns(s) as Record<string, Column>)
    const list = columns.map(([key, column]) => {
      if (key === 'runId') return sql.raw('"held"."id"')
      if (key === 'createdAt' || key === 'updatedAt') return this.time(d.at)
      if (key === 'output') {
        return sql`case when ${out} is null or length(${out}) <= ${room} then ${out} when ${room} > 0 then substr(${out}, 1, ${room}) else '' end`
      }
      if (key === 'outputTruncated') {
        return sql`case when ${out} is not null and length(${out}) > ${room} then 1 else ${said(key, column)} end`
      }
      if (key === 'error') return sql`case when ${detailFits} then ${error} end`
      if (key === 'attempts') return sql`case when ${detailFits} then ${tries} end`
      return said(key, column)
    })
    const newer = sql`excluded.rev > ${s.rev}`
    const sameEnd = sql`(excluded.ended_at is not null and ${s.endedAt} = excluded.ended_at and ${s.attemptCount} = excluded.attempt_count)`
    const moved = (column: AnyTable, name: string) =>
      sql`case when ${newer} then ${sql.raw(`excluded.${name}`)} else ${column} end`
    const keepsOutput = sql`(excluded.output is null and ${sameEnd})`
    const fillsOutput = sql`(${s.output} is null and excluded.output is not null and ${sameEnd})`
    return (
      tx
        .insert(s)
        // The `where` also keeps SQLite from reading the conflict's `on` as the join's.
        .select(
          sql`select ${sql.join(list, sql`, `)} from ${rows} cross join ${held} where ${within}`,
        )
        .onConflictDoUpdate({
          target: [s.runId, s.stepName, s.kind, s.stepIndex],
          set: {
            nodeId: sql`case when ${newer} then coalesce(excluded.node_id, ${s.nodeId}) else ${s.nodeId} end`,
            status: moved(s.status, 'status'),
            attemptCount: moved(s.attemptCount, 'attempt_count'),
            error: moved(s.error, 'error'),
            startedAt: moved(s.startedAt, 'started_at'),
            endedAt: moved(s.endedAt, 'ended_at'),
            attempts: moved(s.attempts, 'attempts'),
            waitUntil: moved(s.waitUntil, 'wait_until'),
            output: sql`case when ${newer} and not ${keepsOutput} then excluded.output when not ${newer} and ${fillsOutput} then excluded.output else ${s.output} end`,
            outputTruncated: sql`case when ${newer} and not ${keepsOutput} then excluded.output_truncated when not ${newer} and ${fillsOutput} then excluded.output_truncated else ${s.outputTruncated} end`,
            rev: moved(s.rev, 'rev'),
            updatedAt: sql`excluded.updated_at`,
          },
          setWhere: or(newer, fillsOutput),
        })
        .returning({ id: s.id })
    )
  }

  /**
   * Puts what the run's deliveries are said to have carried back to what its steps hold, for each figure
   * that has passed its limit: the one case `stepsUpsert` had to read the steps for. A step is delivered as
   * it starts, as it ends and on every resend, so the figure runs ahead of the steps: without this a long
   * run would pass its limit half way and read its steps on every delivery from there on.
   *
   * A figure whose steps really are at the limit is marked as no longer kept (`SAID_KNOWN_BELOW`): such a
   * run is read on every delivery either way, and marking it saves this second read. Runs after
   * `stepsUpsert`, in the delivery's unit, on the run as this delivery's tracker has it.
   */
  private stepsRecount(tx: AnyTable, d: RunDeliveryRecord) {
    const { runs: r, steps: s } = this.t
    const known = sql.raw(String(SAID_KNOWN_BELOW))
    const passed = (column: AnyTable, limit: number) =>
      sql`(${column} > ${limit} and ${column} < ${known})`
    const recounted = (column: AnyTable, limit: number, of: SQL) =>
      sql`case when ${passed(column, limit)} then (select case when ${of} >= ${limit} then ${known} else ${of} end from ${s} where ${s.runId} = ${r.id}) else ${column} end`
    const sum = (of: SQL) => sql`cast(coalesce(sum(${of}), 0) as integer)`
    return tx
      .update(r)
      .set({
        stepsSaid: recounted(r.stepsSaid, d.stepsLimit, sql`cast(count(*) as integer)`),
        stepNamesSaid: recounted(r.stepNamesSaid, d.namesLimit, sum(sql`length(${s.stepName})`)),
        stepOutputsSaid: recounted(
          r.stepOutputsSaid,
          d.outputsLimit,
          sum(sql`length(${s.output})`),
        ),
        stepDetailsSaid: recounted(
          r.stepDetailsSaid,
          d.detailsLimit,
          sum(sql`coalesce(length(${s.error}), 0) + coalesce(length(${s.attempts}), 0)`),
        ),
      })
      .where(
        and(
          // The run is named again inside: there it is the one the key vouches for.
          inArray(
            r.id,
            this.fromKey(tx.select({ id: r.id }), d)
              .innerJoin(r, this.ofRun(d, eq(r.generation, d.generation)))
              .where(this.keyHolds(d)),
          ),
          or(
            passed(r.stepsSaid, d.stepsLimit),
            passed(r.stepNamesSaid, d.namesLimit),
            passed(r.stepOutputsSaid, d.outputsLimit),
            passed(r.stepDetailsSaid, d.detailsLimit),
          ),
        ),
      )
      .returning({ id: r.id })
  }

  /**
   * The config snapshot a version went out with on that account: its step manifest says which node each of
   * the version's steps is. Null when no deploy of it there went out.
   */
  async deployedSnapshot(of: {
    workflowId: string
    connectionId: string
    versionId: string
    versionNumber: number
  }): Promise<string | null> {
    const { deployments: dep } = this.t
    const rows = (await this.db
      .select({ configSnapshot: dep.configSnapshot })
      .from(dep)
      .where(
        and(
          eq(dep.workflowId, of.workflowId),
          eq(dep.connectionId, of.connectionId),
          // A deleted version's deploys lose its id and keep its number.
          or(
            eq(dep.versionId, of.versionId),
            and(isNull(dep.versionId), eq(dep.versionNumber, of.versionNumber)),
          ),
          inArray(dep.status, ['success', 'taken_down']),
        ),
      )
      .orderBy(desc(dep.createdAt), desc(dep.id))
      .limit(1)) as { configSnapshot: string | null }[]
    return rows[0]?.configSnapshot ?? null
  }

  /**
   * Marks as lost the open runs nothing is heard of: one whose tracker last delivered before `before`, and
   * one no tracker has delivered at all that was recorded before `neverBefore` (its deploy cannot reach the
   * app, or carries no tracker). Their revision goes back to the start, so the next word from a tracker,
   * whatever its revision, is taken. `at` is now: what a marked run is stamped with. How many were marked.
   */
  async markNotHeardFrom(before: number, neverBefore: string, at: string): Promise<number> {
    const { runs: r, workflows: w } = this.t
    // A function's calls are recorded with their answer: only a workflow's runs wait to be heard of.
    const ofWorkflow = this.db
      .select({ one: sql`1` })
      .from(w)
      .where(and(eq(w.id, r.workflowId), ne(w.kind, 'script')))
    const rows = await this.db
      .update(r)
      .set({ status: 'lost', runRev: 0, updatedAt: at })
      .where(
        and(
          // Read from the index of the runs still going (`idx_workflow_runs_open`), which is by age: the
          // sweep's own condition, and a bound on the index's column that every run meets (it was
          // recorded before now). Without the two it read every run there is, every hour.
          STILL_GOING,
          lt(r.createdAt, this.time(at)),
          or(
            and(isNotNull(r.heardAt), lt(r.heardAt, before)),
            and(isNull(r.heardAt), lt(r.createdAt, this.time(neverBefore)), exists(ofWorkflow)),
          ),
        ),
      )
      .returning({ id: r.id })
    return rows.length
  }

  /**
   * Deletes up to `limit` runs that were over (ended, or lost) before `before`, oldest first, with their
   * steps: the retention purge, a batch at a time so no statement deletes without bound. A run still
   * going stays however old it is: its tracker would only deliver it again. One that slept for months and
   * ended lately stays too: it is kept from its last word, not from its start. `skip` passes over that
   * many of the oldest, for a caller that could not delete them. How many went.
   */
  async purge(before: string, limit: number, skip = 0): Promise<number> {
    const { runs: r } = this.t
    const old = aliasedTable(r, 'old')
    const batch = this.db
      .select({ id: old.id })
      .from(old)
      .where(
        and(
          // Started before then, which the index answers, and not written since.
          lt(old.createdAt, this.time(before)),
          lt(old.updatedAt, this.time(before)),
          inArray(old.status, [...TERMINAL_RUN_STATUSES, 'lost']),
        ),
      )
      .orderBy(old.createdAt, old.id)
      .limit(limit)
      .offset(skip)
    const rows = await this.db.delete(r).where(inArray(r.id, batch)).returning({ id: r.id })
    return rows.length
  }
}

/**
 * A run that is neither over nor lost, written as `idx_workflow_runs_open`'s own condition (literals, in
 * its order): a planner uses a partial index only for a query it can tell the index covers.
 */
const STILL_GOING = sql.raw("status not in ('complete', 'errored', 'terminated', 'lost')")

/** A lone half of a character pair, or a NUL: neither can be stored as text everywhere. */
// eslint-disable-next-line no-control-regex -- the NUL is what is looked for
const UNSTORABLE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]|\u0000/g

/**
 * Below this a run's `…_said` figure is believed and added to; at it or past it the steps are read
 * instead. Far above any limit a run is held to, and far enough below the end of an integer column that
 * one delivery's worth more never passes it.
 */
const SAID_KNOWN_BELOW = 1_000_000_000

/**
 * What one delivery carries of each thing a run's steps are held to, counted as `stepRowsJson` counts a
 * row's place: by JavaScript's length, which is never less than the database's.
 */
function stepTotals(d: RunDeliveryRecord) {
  let names = 0
  let outputs = 0
  let details = 0
  for (const step of d.steps) {
    names += step.stepName.length
    outputs += step.output?.length ?? 0
    details += (step.error?.length ?? 0) + (step.attempts?.length ?? 0)
  }
  return { steps: d.steps.length, names, outputs, details }
}

/**
 * The delivery's steps as one JSON value, a row each under its column's name, with its place among them
 * from 1 and the characters the rows before it carry, of output (`before`) and of errors and tries
 * (`detailBefore`), and those of names up to and with its own (`namesThrough`): what the statement holds the
 * run's limits against.
 */
function stepRowsJson(d: RunDeliveryRecord): string {
  let before = 0
  let detailBefore = 0
  let namesThrough = 0
  const rows = d.steps.map((step, i) => {
    namesThrough += step.stepName.length
    const row = { ...step, outputTruncated: step.outputTruncated ? 1 : 0, place: i + 1, before, detailBefore, namesThrough } // prettier-ignore
    before += step.output?.length ?? 0
    detailBefore += (step.error?.length ?? 0) + (step.attempts?.length ?? 0)
    return row
  })
  return JSON.stringify(rows, (_key, value: unknown) =>
    typeof value === 'string' ? value.replace(UNSTORABLE, '\uFFFD') : value,
  )
}
