import { describe, expect, it, vi } from 'vitest'
import { newRun, TRACKER_DEFAULTS, type RunState, type StepRow } from '@awaitstep/sdk'
import { countedSql, type CountedSql } from './fixtures/sqlite.js'

// The path the emitted bundle reaches the tracker's rules by.
vi.mock('#awaitstep/run-tracker/index', () => import('@awaitstep/sdk'))

const { RunStorage, ROW_CHARS, ROW_STEPS, STEP_CHARS, PART_CHARS } =
  await import('../runtime/tracker/run-storage.js')

const ID = { workflow: 'workflow', runId: 'r1', createdAt: 1 }
const aRun = (): RunState => newRun(ID, 1_000, TRACKER_DEFAULTS)

function step(n: number, more: Partial<StepRow> = {}): StepRow {
  const name = `s${String(n).padStart(4, '0')}`
  return {
    key: `do:0:${name}`,
    name,
    kind: 'do',
    idx: 0,
    status: 'complete',
    attempt: 1,
    output: '1',
    error: null,
    started_at: n,
    ended_at: n + 1,
    wait_until: null,
    attempts: null,
    paused_for: 0,
    rev: n,
    ...more,
  }
}

const stateChars = (sql: CountedSql) =>
  sql.rows<{ n: number }>(`SELECT length(data) AS n FROM run WHERE part = 'state'`)[0]?.n ?? 0
const ownRows = (sql: CountedSql) =>
  sql.tables > 1 ? sql.rows<{ key: string }>('SELECT key FROM steps ORDER BY key').map((r) => r.key) : [] // prettier-ignore

describe("a run tracker's storage", () => {
  it('writes one row for a call that changes the run and its steps, and makes no table for steps', () => {
    const sql = countedSql()
    const storage = new RunStorage(sql)
    const run = aRun()
    for (let n = 1; n <= 10; n++) {
      storage.store.saveStep(step(n, { status: 'running', ended_at: null, output: null }))
      run.rev = n
      storage.save(run)
      storage.store.saveStep(step(n))
      storage.save(run)
    }
    // Twenty calls, twenty rows.
    expect(sql.written).toBe(20)
    expect(sql.tables).toBe(1)
  })

  it('writes nothing when nothing changed', () => {
    const sql = countedSql()
    const storage = new RunStorage(sql)
    const run = aRun()
    storage.store.saveStep(step(1))
    storage.save(run)
    storage.save(run)
    expect(sql.written).toBe(1)
  })

  it('gives back the run and its steps as they were saved', () => {
    const sql = countedSql()
    const storage = new RunStorage(sql)
    const run: RunState = {
      ...aRun(),
      status: 'complete',
      output: '"done"',
      stepKeys: ['do:0:s0001', 'do:0:s0002'],
      heldEnd: { at: 5, tries: 1, stepKeys: ['do:0:s0001'] },
    }
    storage.store.saveStep(step(1))
    storage.store.saveStep(step(2, { status: 'running', ended_at: null }))
    storage.save(run)
    const again = new RunStorage(sql)
    expect(again.load()).toEqual(run)
    expect(again.store.step('do:0:s0001')).toEqual(step(1))
    expect(again.store.openSteps()).toEqual([step(2, { status: 'running', ended_at: null })])
    expect([...again.store.changedSince(0)].map((s) => s.key)).toEqual(['do:0:s0001', 'do:0:s0002'])
    expect(sql.written).toBe(1)
  })

  it('has no run, and reads no table, where nothing was ever saved', () => {
    const storage = new RunStorage(countedSql())
    expect(storage.load()).toBeUndefined()
    expect(storage.store.step('do:0:s0001')).toBeUndefined()
    expect(storage.store.openSteps()).toEqual([])
  })

  // A step handed out is the caller's own: changing it changes nothing kept until it is saved.
  it('hands out a step that is not the one it keeps', () => {
    const storage = new RunStorage(countedSql())
    storage.store.saveStep(step(1))
    storage.save(aRun())
    const mine = storage.store.step('do:0:s0001')!
    mine.status = 'errored'
    expect(storage.store.step('do:0:s0001')?.status).toBe('complete')
  })

  it('gives a step past the cap a row of its own, once: the ones the app has first, open ones last', () => {
    const sql = countedSql()
    const storage = new RunStorage(sql)
    const run = aRun()
    run.ackedRev = 5
    storage.store.saveStep(step(1, { status: 'running', ended_at: null }))
    for (let n = 2; n <= ROW_STEPS; n++) storage.store.saveStep(step(n))
    storage.save(run)
    expect(sql.written).toBe(1)
    expect(ownRows(sql)).toEqual([])
    // Three more: the open one stays, the oldest the app has leave, then nothing more than needed.
    for (let n = ROW_STEPS + 1; n <= ROW_STEPS + 3; n++) storage.store.saveStep(step(n))
    storage.save(run)
    expect(ownRows(sql)).toEqual(['do:0:s0002', 'do:0:s0003', 'do:0:s0004'])
    expect(sql.written).toBe(1 + 3 + 1)
    // Past the ones the app has, the other ended ones go, oldest first.
    for (let n = ROW_STEPS + 4; n <= ROW_STEPS + 6; n++) storage.store.saveStep(step(n))
    storage.save(run)
    expect(ownRows(sql)).toEqual(['do:0:s0002', 'do:0:s0003', 'do:0:s0004', 'do:0:s0005', 'do:0:s0006', 'do:0:s0007']) // prettier-ignore
    const again = new RunStorage(sql)
    again.load()
    const all = [...again.store.changedSince(0)]
    expect(all.map((s) => s.rev)).toEqual(Array.from({ length: ROW_STEPS + 6 }, (_, i) => i + 1))
    expect(again.store.openSteps().map((s) => s.key)).toEqual(['do:0:s0001'])
  })

  // A thousand saves, each measuring the row: about a second locally, past five on a shared CI machine.
  it('keeps the row of a run of 1,000 steps within its caps, and every step', () => {
    const sql = countedSql()
    const storage = new RunStorage(sql)
    const run = aRun()
    let most = 0
    for (let n = 1; n <= 1_000; n++) {
      storage.store.saveStep(step(n, { output: 'x'.repeat(3_000) }))
      run.rev = n
      storage.save(run)
      most = Math.max(most, stateChars(sql))
    }
    expect(most).toBeLessThanOrEqual(ROW_CHARS)
    const again = new RunStorage(sql)
    again.load()
    expect([...again.store.changedSince(0)]).toHaveLength(1_000)
    expect(again.store.step('do:0:s0001')?.output).toHaveLength(3_000)
    // A call's own row, and one more for each step that left the run's row.
    expect(sql.written).toBeLessThanOrEqual(2_000)
  }, 30_000)

  it('keeps a large step in a row of its own from the start, and there for good', () => {
    const sql = countedSql()
    const storage = new RunStorage(sql)
    const large = step(1, { output: 'x'.repeat(STEP_CHARS + 1) })
    storage.store.saveStep(large)
    storage.store.saveStep(step(2))
    storage.save(aRun())
    expect(ownRows(sql)).toEqual(['do:0:s0001'])
    expect(storage.store.step('do:0:s0001')).toEqual(large)
    // Small again (its output cleared once the app has it): still its own row, not a second copy.
    storage.store.saveStep({ ...large, output: null, rev: 9 })
    storage.save(aRun())
    const again = new RunStorage(sql)
    again.load()
    expect([...again.store.changedSince(0)].map((s) => [s.key, s.rev])).toEqual([['do:0:s0002', 2], ['do:0:s0001', 9]]) // prettier-ignore
  })

  it('moves a step that grows large out of the run’s row', () => {
    const sql = countedSql()
    const storage = new RunStorage(sql)
    storage.store.saveStep(step(1, { status: 'running', ended_at: null, output: null }))
    storage.save(aRun())
    storage.store.saveStep(step(1, { output: 'x'.repeat(STEP_CHARS + 1) }))
    storage.save(aRun())
    expect(ownRows(sql)).toEqual(['do:0:s0001'])
    const again = new RunStorage(sql)
    again.load()
    expect([...again.store.changedSince(0)]).toHaveLength(1)
  })

  // A tracker can stop between two things it waits for. What it finds when it starts again must be what one
  // save left: a read in between that wrote a step's own row would leave the step there and in the run's row.
  it('writes nothing when it is read from, and reads a step on its way to a row of its own from memory', () => {
    const sql = countedSql()
    const storage = new RunStorage(sql)
    const running = step(1, { status: 'running', ended_at: null, output: null })
    storage.store.saveStep(running)
    storage.store.saveStep(step(2, { output: 'x'.repeat(STEP_CHARS + 1) }))
    storage.save(aRun())
    const written = sql.written

    // Grown large, and one in a row of its own changed: both wait for the save.
    const grown = step(1, { output: 'y'.repeat(STEP_CHARS + 1), rev: 5 })
    const changed = step(2, { output: 'z'.repeat(STEP_CHARS + 1), rev: 6 })
    storage.store.saveStep(grown)
    storage.store.saveStep(changed)
    expect(storage.store.openSteps()).toEqual([])
    expect(storage.store.stepsWithError('none')).toEqual([])
    // Each step once, as it is now, in the order it changed.
    expect([...storage.store.changedSince(0)]).toEqual([grown, changed])
    expect(storage.store.step('do:0:s0002')).toEqual(changed)
    expect(sql.written).toBe(written)
    // Clearing what the app has reaches a step that is waiting too.
    storage.store.clearOutputs(5, 100)
    expect(storage.store.step('do:0:s0001')?.output).toBeNull()

    // Stopped here, before the save: it starts again from the last one, with each step in one place.
    const again = new RunStorage(sql)
    again.load()
    expect([...again.store.changedSince(0)].map((s) => [s.key, s.rev, s.status])).toEqual([
      ['do:0:s0001', 1, 'running'],
      ['do:0:s0002', 2, 'complete'],
    ])

    // And the save writes what the reads saw.
    storage.save(aRun())
    const after = new RunStorage(sql)
    after.load()
    expect(
      [...after.store.changedSince(0)].map((s) => [s.key, s.rev, s.output?.[0] ?? null]),
    ).toEqual([
      ['do:0:s0001', 5, null],
      ['do:0:s0002', 6, 'z'],
    ])
  })

  it('clears the outputs the app has, wherever the step is kept', () => {
    const sql = countedSql()
    const storage = new RunStorage(sql)
    storage.store.saveStep(step(1, { output: 'x'.repeat(STEP_CHARS + 1) }))
    storage.store.saveStep(step(2, { output: 'y'.repeat(200) }))
    storage.store.saveStep(step(3, { output: 'z'.repeat(200) }))
    storage.store.saveStep(step(4, { output: 'short' }))
    storage.save(aRun())
    storage.store.clearOutputs(2, 100)
    storage.save(aRun())
    const again = new RunStorage(sql)
    again.load()
    const outputs = [...again.store.changedSince(0)].map((s) => s.output?.[0] ?? null)
    expect(outputs).toEqual([null, null, 'z', 's'])
  })

  it('finds the steps with an error in the run’s row and in rows of their own, in the order of their keys', () => {
    const sql = countedSql()
    const storage = new RunStorage(sql)
    const error = '{"name":"Error","message":"boom"}'
    storage.store.saveStep(step(3, { error, status: 'errored' }))
    storage.store.saveStep(step(1, { error, status: 'errored', attempts: 'x'.repeat(STEP_CHARS) }))
    storage.store.saveStep(step(2))
    storage.save(aRun())
    expect(storage.store.stepsWithError(error).map((s) => s.key)).toEqual([
      'do:0:s0001',
      'do:0:s0003',
    ])
  })

  it('carries the run’s step keys and output in its row while they are small, and in rows of their own when large', () => {
    const sql = countedSql()
    const storage = new RunStorage(sql)
    const run = { ...aRun(), output: '"ok"', stepKeys: ['do:0:s0001'] }
    storage.save(run)
    expect(sql.written).toBe(1)
    const large = { ...run, output: JSON.stringify('x'.repeat(PART_CHARS)) }
    storage.save(large)
    expect(sql.written).toBe(3)
    expect(new RunStorage(sql).load()).toEqual(large)
    // Small again: its own row goes.
    storage.save(run)
    expect(sql.rows<{ part: string }>('SELECT part FROM run').map((r) => r.part)).toEqual(['state'])
    expect(new RunStorage(sql).load()).toEqual(run)
  })

  it('empties everything when the run is replaced', () => {
    const sql = countedSql()
    const storage = new RunStorage(sql)
    for (let n = 1; n <= ROW_STEPS + 2; n++) storage.store.saveStep(step(n))
    storage.save(aRun())
    storage.store.clear()
    expect(new RunStorage(sql).load()).toBeUndefined()
    expect(storage.store.step('do:0:s0001')).toBeUndefined()
    expect([...storage.store.changedSince(0)]).toEqual([])
  })

  // Trackers written before the run's row held steps: every step in the table, the parts in rows of their own.
  it('carries on from storage written with every step in a row of its own', () => {
    const sql = countedSql()
    sql.exec(`CREATE TABLE run (part TEXT PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID`)
    sql.exec(`CREATE TABLE steps (key TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, idx INTEGER NOT NULL,
  status TEXT NOT NULL, attempt INTEGER NOT NULL, output TEXT, error TEXT, started_at INTEGER, ended_at INTEGER,
  wait_until INTEGER, attempts TEXT, paused_for INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL) WITHOUT ROWID`)
    const { stepKeys, output, ...rest } = { ...aRun(), output: '"ok"', stepKeys: ['do:0:s0001'] }
    sql.exec(`INSERT INTO run (part, data) VALUES ('state', ?)`, JSON.stringify(rest))
    sql.exec(`INSERT INTO run (part, data) VALUES ('keys', ?)`, JSON.stringify(stepKeys))
    sql.exec(`INSERT INTO run (part, data) VALUES ('output', ?)`, output)
    const old = step(1, { status: 'running', ended_at: null, output: null })
    sql.exec(
      `INSERT INTO steps (key, name, kind, idx, status, attempt, output, error, started_at, ended_at, wait_until, attempts, paused_for, rev)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...[old.key, old.name, old.kind, old.idx, old.status, old.attempt, old.output, old.error],
      ...[old.started_at, old.ended_at, old.wait_until, old.attempts, old.paused_for, old.rev],
    )
    const storage = new RunStorage(sql)
    const run = storage.load()!
    expect(run).toEqual({ ...rest, stepKeys, output })
    expect(storage.store.openSteps()).toEqual([old])
    // The old step ends where it is; a new one goes in the run's row.
    storage.store.saveStep(step(1, { rev: 7 }))
    storage.store.saveStep(step(2, { rev: 8 }))
    storage.save(run)
    const again = new RunStorage(sql)
    expect(again.load()).toEqual(run)
    expect(ownRows(sql)).toEqual(['do:0:s0001'])
    expect([...again.store.changedSince(0)].map((s) => [s.key, s.status])).toEqual([['do:0:s0001', 'complete'], ['do:0:s0002', 'complete']]) // prettier-ignore
    expect(again.store.openSteps()).toEqual([])
  })
})
