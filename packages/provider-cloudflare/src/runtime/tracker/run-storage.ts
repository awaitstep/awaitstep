// What a run's tracker keeps, in its Durable Object's SQLite. Cloudflare bills a tracker by the rows it
// writes, so the run and the steps still in play are one row, written once for each call: a step gets a row
// of its own only when that row has grown past its caps, or the step itself is large. Emitted into a deployed
// bundle as it is.
import {
  isOpen,
  type RunState,
  type StepRow,
  type TrackerStore,
} from '#awaitstep/run-tracker/index'

/** The part of `SqlStorage` used here. */
export interface Sql {
  exec(query: string, ...bindings: unknown[]): Iterable<unknown> & { toArray(): unknown[] }
}

/** The most steps the run's row holds, and the most characters it is written with. */
export const ROW_STEPS = 64
export const ROW_CHARS = 128 * 1024
/** A step with more than this of output, error and tries has a row of its own from the start. */
export const STEP_CHARS = 4 * 1024
/** The run's step keys, a held end's keys and the run's output ride in the run's row up to this size each. */
export const PART_CHARS = 8 * 1024

/**
 * The run is kept in parts, each written only when it changed: its counters and times change with every
 * event, while the list of its steps' keys (up to 256 KiB), its output and a held end's keys change once.
 * Those three have a row of their own only when they are large.
 */
type Part = 'state' | 'keys' | 'held' | 'output'
type OwnPart = Exclude<Part, 'state'>
const OWN_PARTS: readonly OwnPart[] = ['keys', 'held', 'output']
const PARTS: readonly Part[] = ['state', ...OWN_PARTS]

const RUN_TABLE = `CREATE TABLE IF NOT EXISTS run (part TEXT PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID`
const STEPS_TABLE = `CREATE TABLE IF NOT EXISTS steps (key TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, idx INTEGER NOT NULL,
  status TEXT NOT NULL, attempt INTEGER NOT NULL, output TEXT, error TEXT, started_at INTEGER, ended_at INTEGER,
  wait_until INTEGER, attempts TEXT, paused_for INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL) WITHOUT ROWID`

/** The run's row as it is written: the run, the steps it holds, and the parts small enough to ride in it. */
type StateRow = Omit<RunState, 'stepKeys' | 'output'> & {
  keptSteps?: StepRow[]
  smallParts?: Partial<Record<OwnPart, string>>
}

const stepChars = (s: StepRow): number =>
  s.name.length + (s.output?.length ?? 0) + (s.error?.length ?? 0) + (s.attempts?.length ?? 0)

const byKey = (a: StepRow, b: StepRow): number => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

export class RunStorage {
  readonly store: TrackerStore
  /** The steps in the run's row. */
  private readonly kept = new Map<string, StepRow>()
  /** Steps with a row of their own that this call changed: written once, by the save at its end. */
  private readonly unwritten = new Map<string, StepRow>()
  /** Steps this call saved. Until it is over they are handed out as they are, later as copies. */
  private readonly fresh = new Set<string>()
  /** The parts as last written, so a part that did not change is not written again. */
  private saved: Partial<Record<Part, string>> = {}
  /** Which tables exist. Each is made by its first write, so a tracker that holds nothing stores nothing. */
  private runTable = false
  private stepsTable = false

  constructor(private readonly sql: Sql) {
    this.store = {
      step: (key) => {
        const kept = this.kept.get(key)
        if (kept) return this.out(kept)
        return this.unwritten.get(key) ?? this.stored(key)
      },
      saveStep: (row) => this.saveStep(row),
      openSteps: () => this.both((s) => isOpen(s), `ended_at IS NULL OR (kind = 'inline' AND status = 'running')`), // prettier-ignore
      // Read as it is asked for, not all at once: a delivery stops reading once it is full.
      changedSince: (rev) => this.changedSince(rev),
      stepsWithError: (error) => this.both((s) => s.error === error, 'error = ?', error),
      clearOutputs: (upto, over) => {
        if (this.stepsTable) {
          this.rows('UPDATE steps SET output = NULL WHERE rev <= ? AND length(output) > ?', upto, over) // prettier-ignore
        }
        for (const held of [this.kept, this.unwritten]) {
          for (const s of held.values()) {
            if (s.rev <= upto && s.output !== null && s.output.length > over) {
              held.set(s.key, { ...s, output: null })
            }
          }
        }
      },
      clear: () => {
        this.kept.clear()
        this.unwritten.clear()
        this.fresh.clear()
        if (this.stepsTable) this.rows('DELETE FROM steps')
        if (this.runTable) this.rows('DELETE FROM run')
        this.saved = {}
      },
    }
  }

  private rows<T>(query: string, ...bindings: unknown[]): T[] {
    return this.sql.exec(query, ...bindings).toArray() as T[]
  }

  private out(row: StepRow): StepRow {
    return this.fresh.has(row.key) ? row : { ...row }
  }

  private stored(key: string): StepRow | undefined {
    return this.stepsTable
      ? this.rows<StepRow>('SELECT * FROM steps WHERE key = ?', key)[0]
      : undefined
  }

  /** A step stays where it is: in the run's row while it is small, else in a row of its own for good. */
  private saveStep(row: StepRow): void {
    const own = !this.kept.has(row.key) && (this.unwritten.has(row.key) || !!this.stored(row.key))
    if (!own && stepChars(row) <= STEP_CHARS) {
      this.kept.set(row.key, row)
      this.fresh.add(row.key)
      return
    }
    this.kept.delete(row.key)
    this.unwritten.set(row.key, row)
  }

  // A read writes nothing. Steps on their way to rows of their own (`unwritten`) are read from memory, ahead
  // of what the table still holds of them, and are written by `save` in one go with the run's row: a tracker
  // that stops between two things it waits for then finds the row and the table as one save left them, never
  // a step in both.

  /** The steps held here, in the run's row or on their way to rows of their own. */
  private held(): StepRow[] {
    return [...this.kept.values(), ...this.unwritten.values()]
  }

  /** The steps of the run's row and of the table that match, in the order of their keys. */
  private both(match: (s: StepRow) => boolean, where: string, ...bindings: unknown[]): StepRow[] {
    const found = this.held()
      .filter(match)
      .map((s) => this.out(s))
    if (this.stepsTable) {
      for (const row of this.rows<StepRow>(`SELECT * FROM steps WHERE ${where}`, ...bindings)) {
        if (!this.unwritten.has(row.key)) found.push(row)
      }
    }
    return found.sort(byKey)
  }

  private *changedSince(rev: number): Iterable<StepRow> {
    const held = this.held()
      .filter((s) => s.rev > rev)
      .sort((a, b) => a.rev - b.rev)
    let next = 0
    if (this.stepsTable) {
      const own = this.sql.exec('SELECT * FROM steps WHERE rev > ? ORDER BY rev', rev)
      for (const row of own as Iterable<StepRow>) {
        if (this.unwritten.has(row.key)) continue
        while (next < held.length && held[next]!.rev <= row.rev) yield this.out(held[next++]!)
        yield row
      }
    }
    while (next < held.length) yield this.out(held[next++]!)
  }

  private writeSteps(): void {
    if (this.unwritten.size === 0) return
    if (!this.stepsTable) {
      this.sql.exec(STEPS_TABLE)
      this.stepsTable = true
    }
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

  private parts(run: RunState): Record<Part, string | null> {
    const { stepKeys, output, heldEnd, ...rest } = run
    const own: Record<OwnPart, string | null> = {
      keys: stepKeys ? JSON.stringify(stepKeys) : null,
      held: heldEnd?.stepKeys ? JSON.stringify(heldEnd.stepKeys) : null,
      output,
    }
    const smallParts: Partial<Record<OwnPart, string>> = {}
    for (const part of OWN_PARTS) {
      const data = own[part]
      if (data === null || data.length > PART_CHARS) continue
      smallParts[part] = data
      own[part] = null
    }
    const row: StateRow = {
      ...rest,
      heldEnd: heldEnd && { ...heldEnd, stepKeys: undefined },
      keptSteps: [...this.kept.values()],
      smallParts,
    }
    return { ...own, state: JSON.stringify(row) }
  }

  /**
   * The run's row within its caps: the steps over them get rows of their own. First the ones the app has
   * (ended, and delivered), then the other ended ones, then open ones; of each, the longest unchanged first.
   */
  private fitted(run: RunState): Record<Part, string | null> {
    let parts = this.parts(run)
    if (this.kept.size <= ROW_STEPS && parts.state!.length <= ROW_CHARS) return parts
    const rank = (s: StepRow) => (isOpen(s) ? 2 : s.rev > run.ackedRev ? 1 : 0)
    const leaving = [...this.kept.values()].sort((a, b) => rank(a) - rank(b) || a.rev - b.rev)
    let chars = parts.state!.length
    for (const s of leaving) {
      if (this.kept.size <= ROW_STEPS && chars <= ROW_CHARS) break
      this.kept.delete(s.key)
      this.unwritten.set(s.key, s)
      chars -= JSON.stringify(s).length + 1
    }
    parts = this.parts(run)
    return parts
  }

  /** Writes the run and the steps changed since the last save. With no run there is nothing to keep. */
  save(run: RunState | undefined): void {
    this.fresh.clear()
    if (!run) {
      this.unwritten.clear()
      return
    }
    const parts = this.fitted(run)
    this.writeSteps()
    if (!this.runTable) {
      this.sql.exec(RUN_TABLE)
      this.runTable = true
    }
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

  /** The run as last saved. A tracker that never held one, or has deleted itself, has no tables to read. */
  load(): RunState | undefined {
    this.forget()
    const tables = this.rows<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('run', 'steps')`,
    ).map((t) => t.name)
    this.runTable = tables.includes('run')
    this.stepsTable = tables.includes('steps')
    if (!this.runTable) return undefined
    for (const row of this.rows<{ part: Part; data: string }>('SELECT part, data FROM run')) {
      this.saved[row.part] = row.data
    }
    if (!this.saved.state) return undefined
    const { keptSteps, smallParts, ...rest } = JSON.parse(this.saved.state) as StateRow
    for (const s of keptSteps ?? []) this.kept.set(s.key, s)
    const part = (name: OwnPart) => smallParts?.[name] ?? this.saved[name]
    const [keys, held] = [part('keys'), part('held')]
    const run = rest as RunState
    run.stepKeys = keys ? (JSON.parse(keys) as string[]) : null
    run.output = part('output') ?? null
    if (run.heldEnd && held) run.heldEnd.stepKeys = JSON.parse(held) as string[]
    return run
  }

  /** Nothing is stored any more (the tracker deleted all of it): nothing is remembered either. */
  forget(): void {
    this.kept.clear()
    this.unwritten.clear()
    this.fresh.clear()
    this.saved = {}
    this.runTable = false
    this.stepsTable = false
  }
}
