// The run tracker on Cloudflare: one SQLite Durable Object per run, exported by the workflow's own Worker. It
// keeps the run's journal, asks the platform about a run that has gone quiet, and delivers what changed to
// the app. One alarm drives all of it, and nothing here calls Cloudflare's REST API. Emitted into a deployed
// bundle as it is; the rules it follows are the provider-neutral ones in `#awaitstep/run-tracker`.
import { DurableObject } from 'cloudflare:workers'
import {
  alarmToSet,
  applyAck,
  applyEvents,
  applyHistory,
  applyProbe,
  applySendFailure,
  boundedText,
  buildDelivery,
  historyDue,
  nudge,
  probeDue,
  reportCredentials,
  RUN_ID_CHARS,
  sendDue,
  sendNow,
  signedHeaders,
  startHistory,
  TRACKER_DEFAULTS,
  trackerName,
  verifiedKey,
  type JournalEvent,
  type PlatformAnswer,
  type RunDelivery,
  type RunIdentity,
  type RunSink,
  type RunState,
  type StepRow,
  type TrackerStore,
} from '#awaitstep/run-tracker/index'
import { probeInstance, readHistory, type WorkflowBinding } from './platform-reader.js'

/** What a Worker that carries a tracker has in its `env`. */
export interface TrackerEnv {
  /** The tracker's own class, bound: a run's tracker is reached by the run's name. */
  AWAITSTEP_RUN_TRACKER?: DurableObjectNamespace
  /** The workflow this Worker runs. */
  WORKFLOW?: WorkflowBinding
  /** Where deliveries are posted, and the deploy's token they are signed with. */
  AWAITSTEP_REPORT_URL?: string
  AWAITSTEP_REPORT_TOKEN?: string
}

/** What the Worker calls on a run's tracker. */
export interface TrackerStub {
  events(run: RunIdentity, events: JournalEvent[]): Promise<void>
  flush(): Promise<FlushAnswer | null>
}

export interface FlushAnswer {
  status: string
  rev: number
  ackedRev: number
}

export const FLUSH_PATH = '/__awaitstep/flush'
const FLUSH_BODY_BYTES = 1024
const ACK_BODY_BYTES = 1024
const PROBE_TIMEOUT_MS = 10_000
/** The most checks and sends one alarm makes before it re-arms. */
const MAX_TURNS = 8
/** How long a run this Worker created may sit before its first line runs. */
const START_GRACE_MS = 30_000

/**
 * The run is kept in parts, each written only when it changed: its counters and times change with every
 * event, while the list of its steps' keys (up to 256 KiB), its output and a held end's keys change once.
 */
type Part = 'state' | 'keys' | 'held' | 'output'
const PARTS: readonly Part[] = ['state', 'keys', 'held', 'output']

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS run (part TEXT PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS steps (key TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, idx INTEGER NOT NULL,
  status TEXT NOT NULL, attempt INTEGER NOT NULL, output TEXT, error TEXT, started_at INTEGER, ended_at INTEGER,
  wait_until INTEGER, attempts TEXT, paused_for INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL) WITHOUT ROWID`,
]

function partsOf(run: RunState): Record<Part, string | null> {
  const { stepKeys, output, heldEnd, ...rest } = run
  return {
    state: JSON.stringify({ ...rest, heldEnd: heldEnd && { ...heldEnd, stepKeys: undefined } }),
    keys: stepKeys ? JSON.stringify(stepKeys) : null,
    held: heldEnd?.stepKeys ? JSON.stringify(heldEnd.stepKeys) : null,
    output,
  }
}

function runOf(parts: Partial<Record<Part, string>>): RunState | undefined {
  if (!parts.state) return undefined
  const run = JSON.parse(parts.state) as RunState
  run.stepKeys = parts.keys ? (JSON.parse(parts.keys) as string[]) : null
  run.output = parts.output ?? null
  if (run.heldEnd && parts.held) run.heldEnd.stepKeys = JSON.parse(parts.held) as string[]
  return run
}

export function trackerFor(
  ns: DurableObjectNamespace,
  run: { workflow: string; runId: string },
): TrackerStub {
  return ns.get(ns.idFromName(trackerName(run))) as unknown as TrackerStub
}

/** The journal's sink: each batch of events is one call to the run's tracker. */
export function trackerSink(ns: DurableObjectNamespace | undefined): RunSink {
  // One stub for the run of the code: calls made on the same stub reach the tracker in the order they were
  // made, which calls on stubs of their own need not. One that failed is not used again.
  let stub: TrackerStub | undefined
  return {
    // A test session stands a namespace of its own in for the tracker's, whose calls cost the run nothing.
    unmetered: (ns as { unmetered?: boolean } | undefined)?.unmetered === true,
    emit: async (run, events) => {
      if (!ns) return
      const tracker = (stub ??= trackerFor(ns, run))
      try {
        await tracker.events(run, events)
      } catch (err) {
        if (stub === tracker) stub = undefined
        throw err
      }
    },
  }
}

/**
 * `POST /__awaitstep/flush`, signed by the app with this deploy's token: the run's tracker asks the platform
 * and delivers now. The app calls it after a control button, so the run's page need not wait for the pace.
 */
async function flushed(request: Request, env: TrackerEnv, workflow: string): Promise<Response> {
  const ns = env.AWAITSTEP_RUN_TRACKER
  const own = reportCredentials(env.AWAITSTEP_REPORT_TOKEN)
  if (!ns || !own) return new Response(null, { status: 404 })
  // Read and checked only up to a small size: the route is public, and an unsigned caller costs next to nothing.
  const body = await boundedText(request.body, FLUSH_BODY_BYTES)
  if (body === null) return new Response(null, { status: 413 })
  const key = await verifiedKey(
    (k) => (k === own.key ? own.secret : undefined),
    (name) => request.headers.get(name),
    'flush',
    body,
  )
  if (!key) return new Response(null, { status: 401 })
  let asked: { runId?: unknown } | null
  try {
    asked = JSON.parse(body) as { runId?: unknown } | null
  } catch {
    return new Response(null, { status: 400 })
  }
  const runId = asked && typeof asked === 'object' ? asked.runId : undefined
  if (typeof runId !== 'string' || runId.length === 0 || runId.length > RUN_ID_CHARS) {
    return new Response(null, { status: 400 })
  }
  const state = await trackerFor(ns, { workflow, runId }).flush()
  return state ? Response.json(state) : new Response(null, { status: 404 })
}

/**
 * The Worker's `env` with its own workflow's binding telling a run's tracker that the run was created, once
 * the platform has taken it: a run that never runs a line is then still watched.
 */
function startsTracked<Env extends TrackerEnv>(env: Env, workflow: string): Env {
  const binding = env.WORKFLOW as
    | (WorkflowBinding & {
        create(options?: unknown): Promise<{ id: string }>
        createBatch(batch: unknown): Promise<{ id: string }[]>
      })
    | undefined
  const ns = env.AWAITSTEP_RUN_TRACKER
  if (!binding || !ns) return env
  const told = async (runId: string): Promise<void> => {
    const at = Date.now()
    try {
      await trackerFor(ns, { workflow, runId }).events({ workflow, runId, createdAt: 0 }, [
        { t: 'created', at, expectBy: at + START_GRACE_MS },
      ])
    } catch {
      // A run is started whether or not its tracker could be told: its own first line tells it again.
    }
  }
  const WORKFLOW = {
    async create(options?: unknown) {
      const instance = await binding.create(options)
      await told(instance.id)
      return instance
    },
    async createBatch(batch: unknown) {
      const instances = await binding.createBatch(batch)
      await Promise.all(instances.map((instance) => told(instance.id)))
      return instances
    },
    get: (id: string) => binding.get(id),
  }
  return { ...env, WORKFLOW }
}

type Handler = (first: unknown, env: never, ctx: unknown) => unknown

/**
 * The Worker's handlers with the tracker's part added: the flush route answered ahead of the Worker's own
 * `fetch`, and every handler that can start a run given the `env` that tells the run's tracker of it.
 */
export function trackedHandlers<Env extends TrackerEnv>(
  handlers: Record<string, unknown>,
  workflow: string,
): Record<string, unknown> {
  const own = (name: string) =>
    typeof handlers[name] === 'function' ? (handlers[name] as Handler) : undefined
  const tracked = (name: string) => {
    const handler = own(name)
    return handler
      ? {
          [name]: (first: unknown, env: Env, ctx: unknown) =>
            handler(first, startsTracked(env, workflow) as never, ctx),
        }
      : {}
  }
  return {
    ...handlers,
    ...tracked('scheduled'),
    ...tracked('queue'),
    fetch(request: Request, env: Env, ctx: unknown) {
      // At the end of the path: a route may give the Worker only part of a host.
      if (request.method === 'POST' && new URL(request.url).pathname.endsWith(FLUSH_PATH)) {
        return flushed(request, env, workflow)
      }
      const handler = own('fetch')
      if (!handler) return new Response('Not found', { status: 404 })
      return handler(request, startsTracked(env, workflow) as never, ctx)
    },
  }
}

/** The tracker's class for a Worker: exported by its entry under the name its config binds. */
export function runTracker<Env extends TrackerEnv>() {
  return class AwaitstepRunTracker extends DurableObject<Env> implements TrackerStub {
    run: RunState | undefined
    readonly cfg = TRACKER_DEFAULTS
    readonly store: TrackerStore
    /** The parts as last written, so a part that did not change is not written again. */
    saved: Partial<Record<Part, string>> = {}
    busy = false
    again = false
    readonly unwritten = new Map<string, StepRow>()
    /** Whether the tables exist. They are made by the first write, so a tracker that holds nothing stores nothing. */
    tables = false

    constructor(ctx: DurableObjectState, env: Env) {
      super(ctx, env)
      this.load()
      this.store = {
        step: (key) =>
          this.unwritten.get(key) ??
          (this.tables
            ? this.rows<StepRow>('SELECT * FROM steps WHERE key = ?', key)[0]
            : undefined),
        // Step rows changed by one call are written once, at its end: a start and an end that arrive
        // together are one row written, not two.
        saveStep: (row) => void this.unwritten.set(row.key, row),
        openSteps: () => {
          this.writeSteps()
          // As `isOpen` has it.
          return this.rows<StepRow>(
            `SELECT * FROM steps WHERE ended_at IS NULL OR (kind = 'inline' AND status = 'running')`,
          )
        },
        // The cursor, not an array: a delivery stops reading once it is full.
        changedSince: (rev) => {
          this.writeSteps()
          return this.ctx.storage.sql.exec('SELECT * FROM steps WHERE rev > ? ORDER BY rev', rev) as unknown as Iterable<StepRow> // prettier-ignore
        },
        stepsWithError: (error) => {
          this.writeSteps()
          return this.rows<StepRow>('SELECT * FROM steps WHERE error = ?', error)
        },
        clearOutputs: (upto, over) => {
          this.writeSteps()
          this.rows('UPDATE steps SET output = NULL WHERE rev <= ? AND length(output) > ?', upto, over) // prettier-ignore
        },
        clear: () => {
          this.unwritten.clear()
          this.schema()
          this.rows('DELETE FROM steps')
          this.rows('DELETE FROM run')
          this.saved = {}
        },
      }
    }

    rows<T>(query: string, ...bindings: unknown[]): T[] {
      return this.ctx.storage.sql.exec(query, ...(bindings as SqlStorageValue[])).toArray() as T[]
    }

    writeSteps(): void {
      if (this.unwritten.size === 0) return
      this.schema()
      for (const s of this.unwritten.values()) {
        this.rows(
          `INSERT INTO steps (key, name, kind, idx, status, attempt, output, error, started_at, ended_at, wait_until, attempts, paused_for, rev)
VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
ON CONFLICT(key) DO UPDATE SET status = ?5, attempt = ?6, output = ?7, error = ?8, started_at = ?9, ended_at = ?10,
  wait_until = ?11, attempts = ?12, paused_for = ?13, rev = ?14`,
          s.key,
          s.name,
          s.kind,
          s.idx,
          s.status,
          s.attempt,
          s.output,
          s.error,
          s.started_at,
          s.ended_at,
          s.wait_until,
          s.attempts,
          s.paused_for,
          s.rev,
        )
      }
      this.unwritten.clear()
    }

    /** The run as last saved. A tracker that never held one, or has deleted itself, has no tables to read. */
    load(): void {
      this.unwritten.clear()
      this.run = undefined
      this.saved = {}
      this.tables =
        this.rows(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'run'`).length > 0
      if (!this.tables) return
      for (const row of this.rows<{ part: Part; data: string }>('SELECT part, data FROM run')) {
        this.saved[row.part] = row.data
      }
      this.run = runOf(this.saved)
    }

    schema(): void {
      if (this.tables) return
      for (const query of SCHEMA) this.ctx.storage.sql.exec(query)
      this.tables = true
    }

    save(): void {
      const run = this.run
      if (!run) {
        this.unwritten.clear()
        return
      }
      this.schema()
      this.writeSteps()
      const parts = partsOf(run)
      for (const part of PARTS) {
        const data = parts[part]
        if (data === (this.saved[part] ?? null)) continue
        if (data === null) {
          this.rows('DELETE FROM run WHERE part = ?', part)
          delete this.saved[part]
        } else {
          this.rows('INSERT INTO run (part, data) VALUES (?1, ?2) ON CONFLICT(part) DO UPDATE SET data = ?2', part, data) // prettier-ignore
          this.saved[part] = data
        }
      }
    }

    /** Sets the alarm only when it has to fire sooner than the one already set: that one re-arms when it fires. */
    async arm(): Promise<void> {
      const run = this.run
      if (!run) return
      const next = alarmToSet(run, Date.now())
      if (next === null) return
      run.alarmAt = next
      await this.ctx.storage.setAlarm(next)
    }

    /**
     * Whether an identity names this tracker. Whoever calls says which run its events are of; a tracker takes
     * only its own run's, so no caller makes one run's tracker speak for another.
     */
    names(id: RunIdentity): boolean {
      const ns = this.env.AWAITSTEP_RUN_TRACKER
      try {
        return !!ns && ns.idFromName(trackerName(id)).equals(this.ctx.id)
      } catch {
        return false
      }
    }

    async events(id: RunIdentity, events: JournalEvent[]): Promise<void> {
      try {
        if (!this.names(id)) return
        this.run = applyEvents(this.run, this.store, id, events, Date.now(), this.cfg)
        await this.arm()
        this.save()
      } catch (err) {
        // Never back into the workflow: a run does not fail because its journal could not be kept.
        console.error('run tracker: events', err instanceof Error ? err.message : String(err))
        try {
          // Half-applied events are not kept: back to what was last saved.
          this.load()
        } catch {
          // Storage itself is failing; the next call starts from it again.
        }
      }
    }

    async flush(): Promise<FlushAnswer | null> {
      if (!this.run) return null
      try {
        if (nudge(this.run, Date.now(), this.cfg)) {
          await this.cycle(false)
          // What the check itself changed goes now too, not at the next pace.
          if (this.run) {
            sendNow(this.run, Date.now())
            await this.cycle(false)
          }
        }
      } catch (err) {
        console.error('run tracker: flush', err instanceof Error ? err.message : String(err))
      }
      const run = this.run
      return run ? { status: run.status, rev: run.rev, ackedRev: run.ackedRev } : null
    }

    async alarm(): Promise<void> {
      // Never throws: a throwing alarm is retried a few times and then dropped, and the run would go unwatched.
      try {
        if (!this.run) return
        this.run.alarmAt = null
        await this.cycle()
      } catch (err) {
        console.error('run tracker: alarm', err instanceof Error ? err.message : String(err))
        try {
          const at = Date.now() + 60_000
          if (this.run) this.run.alarmAt = at
          await this.ctx.storage.setAlarm(at)
          this.save()
        } catch {
          // Nothing left to try; the app's own "not heard from" check covers it.
        }
      }
    }

    /**
     * Does what is due (expire, ask the platform, read its record, send), then sets the alarm for what is next.
     * `laterParts`: whether a record already begun is read on here. Not from a flush, which someone waits for:
     * a long record is seconds a part, and the alarm goes on with it.
     */
    async cycle(laterParts = true): Promise<void> {
      if (this.busy) {
        this.again = true
        return
      }
      this.busy = true
      try {
        do {
          this.again = false
          for (let turn = 0; turn < MAX_TURNS; turn++) {
            const run = this.run
            if (!run) return
            const now = Date.now()
            if (run.expiresAt <= now) {
              // Nothing is left behind, tables included: a tracker with no storage and no alarm costs nothing.
              this.run = undefined
              this.saved = {}
              this.tables = false
              this.unwritten.clear()
              await this.ctx.storage.deleteAlarm()
              await this.ctx.storage.deleteAll()
              return
            }
            if (probeDue(run, now)) {
              const answer = await this.probe(run)
              // The run may have been replaced, or have ended, while the platform was asked.
              if (this.run?.generation === run.generation) {
                applyProbe(this.run, this.store, answer, Date.now(), this.cfg, Math.random, now)
              }
              this.save()
              continue
            }
            if (historyDue(run, this.store, now) && (laterParts || !run.history)) {
              // An end with gaps: the platform's own record fills them, a part at a time. Counted and saved
              // before it is read: a reading the tracker does not come back from is then not made for ever.
              const tried = startHistory(run)
              this.save()
              if (!tried) continue
              const life = run.restartedAt
              const slice = await readHistory(
                this.env.WORKFLOW,
                run.runId,
                run.history?.cursor ?? 0,
              )
              // Not if the run was replaced or restarted meanwhile: the record read is then another life's.
              const current = this.run
              if (current?.generation === run.generation && current.restartedAt === life) {
                applyHistory(current, this.store, slice, Date.now())
              }
              this.save()
              continue
            }
            if (sendDue(run, now)) {
              await this.send(run)
              this.save()
              continue
            }
            break
          }
        } while (this.again)
      } finally {
        this.busy = false
      }
      await this.arm()
      this.save()
    }

    async probe(run: RunState): Promise<PlatformAnswer> {
      let timer: ReturnType<typeof setTimeout> | null = null
      try {
        return await Promise.race([
          probeInstance(this.env.WORKFLOW, run.runId),
          new Promise<PlatformAnswer>((resolve) => {
            timer = setTimeout(() => resolve({ kind: 'unread' }), PROBE_TIMEOUT_MS)
          }),
        ])
      } catch {
        return { kind: 'unread' }
      } finally {
        // No timer left behind: the tracker must be free to sleep.
        clearTimeout(timer)
      }
    }

    async send(run: RunState): Promise<void> {
      const delivery = buildDelivery(run, this.store, this.cfg)
      let result: { ack: number } | { retryAfterMs?: number; refused?: boolean }
      try {
        result = await this.deliver(delivery)
      } catch {
        result = {}
      }
      const now = Date.now()
      const current = this.run
      if (!current || current.generation !== run.generation) return
      if ('ack' in result) applyAck(current, this.store, result.ack, delivery, now, this.cfg)
      else applySendFailure(current, result, now, this.cfg)
    }

    async deliver(
      delivery: RunDelivery,
    ): Promise<{ ack: number } | { retryAfterMs?: number; refused?: boolean }> {
      const url = this.env.AWAITSTEP_REPORT_URL
      const credentials = reportCredentials(this.env.AWAITSTEP_REPORT_TOKEN)
      if (!url || !credentials) return { refused: true }
      const body = JSON.stringify(delivery)
      // Not `AbortSignal.timeout`: its timer stays set after the answer has come, and a tracker with a timer
      // set can't sleep. Measured on Cloudflare: 10 s of billed time after every send.
      const abort = new AbortController()
      const timer = setTimeout(() => abort.abort(), this.cfg.sendTimeoutMs)
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(await signedHeaders(credentials, 'run-report', body)),
          },
          body,
          // Never followed: a redirect would hand the delivery, outputs and all, to wherever it points.
          redirect: 'manual',
          signal: abort.signal,
        })
        if (res.ok) {
          // The answer is a few bytes; whoever answers does not get to send more than that.
          const text = await boundedText(res.body, ACK_BODY_BYTES).catch(() => null)
          let rev: unknown
          try {
            rev = text ? (JSON.parse(text) as { rev?: unknown } | null)?.rev : undefined
          } catch {
            rev = undefined
          }
          // Only the app's own answer is an ack. Anything else that says "ok" (a proxy's page, another
          // server at the address) took nothing: the delivery is sent again, further and further apart.
          return typeof rev === 'number' ? { ack: rev } : {}
        }
        // No body left unread: an open connection would keep the tracker awake.
        await res.body?.cancel()
        if (res.status === 429 || res.status === 503) {
          const after = Number(res.headers.get('retry-after') ?? Number.NaN)
          return Number.isFinite(after) && after > 0 ? { retryAfterMs: after * 1000 } : {}
        }
        const redirected = res.status >= 300 && res.status < 400
        return { refused: redirected || [400, 401, 403, 413].includes(res.status) }
      } finally {
        clearTimeout(timer)
      }
    }
  }
}
