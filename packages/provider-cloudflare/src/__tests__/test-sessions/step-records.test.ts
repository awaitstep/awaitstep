import { describe, expect, it } from 'vitest'
import { TEST_STEP_ERROR_LIMIT } from '@awaitstep/codegen'
import type { JournalEvent } from '@awaitstep/sdk'
import {
  MAX_BYTES,
  MAX_INSTANCES,
  MAX_MARKER_LINE,
  MAX_NAME,
  MAX_STEPS,
  parseStepMarker,
  stepMarker,
  StepRecords,
  stepsFromLines,
  stepToken,
  type StepEvent,
} from '../../test-sessions/step-records.js'

const marker = stepMarker('sess-1')
const CREATED = 1_000

/** A journal event as the entry prints it, for a run of the given id. */
const said = (
  event: Record<string, unknown>,
  over: { runId?: string; codeAt?: number; cut?: boolean } = {},
): StepEvent =>
  ({
    run: {
      workflow: 'workflow',
      runId: over.runId ?? 'i-1',
      createdAt: CREATED,
      codeAt: over.codeAt ?? CREATED,
    },
    event: { expectBy: 99_999, ...event } as JournalEvent,
    cut: over.cut ?? false,
  }) as StepEvent

const ref = (name = 'Fetch', kind = 'do', index = 0) => ({ name, kind, index })
const start = (at: number, attempt = 1, name = 'Fetch') =>
  ({ t: 'step-start', ...ref(name), attempt, at }) as const
const end = (at: number, more: Record<string, unknown> = {}, attempt = 1, name = 'Fetch') =>
  ({ t: 'step-end', ...ref(name), attempt, status: 'complete', at, ...more }) as const
const BOOM = { name: 'Error', message: 'boom' }

/** What a session's entry prints for an event. */
const lineOf = (given: StepEvent, mark = marker) =>
  `${mark}${JSON.stringify({ ...given.run, cut: given.cut, event: given.event })}`
const rawLine = (value: Record<string, unknown>) => `${marker}${JSON.stringify(value)}`
const wire = {
  runId: 'i-1',
  createdAt: CREATED,
  cut: false,
  event: { t: 'run-start', at: 5, expectBy: 9 },
}

describe('parseStepMarker', () => {
  it('reads a well-formed line, also after what the runtime puts before it', () => {
    const given = said({ t: 'run-start', at: 5 })
    const parsed = parseStepMarker(lineOf(given), marker)
    expect(parsed).toMatchObject({
      run: { runId: 'i-1', createdAt: CREATED, codeAt: CREATED },
      event: { t: 'run-start', at: 5 },
      cut: false,
    })
    expect(parseStepMarker(`[wrangler:info] ${lineOf(given)}`, marker)).toEqual(parsed)
  })

  it('carries a cut mark through', () => {
    expect(parseStepMarker(lineOf(said(end(5), { cut: true })), marker)!.cut).toBe(true)
  })

  it.each([
    ['another session’s marker', `${stepMarker('sess-2')}${JSON.stringify(wire)}`],
    ['no marker', JSON.stringify(wire)],
    ['not JSON', `${marker}{nope`],
    ['an array', rawLine([wire] as never)],
    ['no run id', rawLine({ ...wire, runId: undefined })],
    ['an empty run id', rawLine({ ...wire, runId: '' })],
    ['a run id the API would not take', rawLine({ ...wire, runId: 'i'.repeat(101) })],
    ['a creation time that is not a number', rawLine({ ...wire, createdAt: '1000' })],
    ['no event', rawLine({ ...wire, event: undefined })],
    ['an event that is not an object', rawLine({ ...wire, event: 'run-start' })],
    [
      'an event of an unknown kind',
      rawLine({ ...wire, event: { t: 'paused', at: 5, expectBy: 9 } }),
    ],
    [
      'a mark of a kind that is not inline',
      rawLine({
        ...wire,
        event: { t: 'mark', what: 'start', name: 'x', kind: 'do', index: 0, at: 5, expectBy: 9 },
      }),
    ],
    ['an oversize line', rawLine({ ...wire, junk: 'x'.repeat(MAX_MARKER_LINE) })],
  ])('rejects %s', (_label, text) => {
    expect(parseStepMarker(text, marker)).toBeNull()
  })

  it('holds a line it did not write to a test’s limits for names and errors', () => {
    const parsed = parseStepMarker(
      lineOf(
        said(
          end(5, {
            status: 'errored',
            name: 'n'.repeat(5_000),
            error: { name: 'E'.repeat(5_000), message: 'm'.repeat(40_000) },
          }),
        ),
      ),
      marker,
    )!
    const kept = parsed.event as Extract<JournalEvent, { t: 'step-end' }>
    expect(kept.name.length).toBeLessThanOrEqual(MAX_NAME)
    expect(kept.error!.name).toHaveLength(100)
    expect(kept.error!.message.length).toBeLessThanOrEqual(TEST_STEP_ERROR_LIMIT + 1)
  })
})

function steps(records: StepRecords, id = 'i-1') {
  return records.read(id).steps
}

describe('StepRecords', () => {
  it('records retries with their errors, then the finish', () => {
    const records = new StepRecords()
    records.write(said({ t: 'run-start', at: 1 }))
    records.write(said(start(2, 1)))
    records.write(said(end(3, { status: 'retrying', error: BOOM }, 1)))
    records.write(said(start(4, 2)))
    records.write(said(end(5, { status: 'retrying', error: BOOM }, 2)))
    records.write(said(start(6, 3)))
    records.write(said(end(7, { output: '{"ok":1}' }, 3)))
    const [step] = steps(records)
    expect(step).toMatchObject({
      name: 'Fetch',
      kind: 'do',
      index: 1,
      status: 'complete',
      attemptCount: 3,
      output: { ok: 1 },
      start: new Date(2).toISOString(),
      end: new Date(7).toISOString(),
    })
    expect(step!.error).toBeUndefined()
    expect(step!.attempts!.map((a) => [a.number, a.error?.message])).toEqual([
      [1, 'boom'],
      [2, 'boom'],
      [3, undefined],
    ])
  })

  it('shows a step that is being retried as running', () => {
    const records = new StepRecords()
    records.write(said(start(2, 1)))
    records.write(said(end(3, { status: 'retrying', error: BOOM }, 1)))
    expect(steps(records)[0]).toMatchObject({ status: 'running', attemptCount: 1 })
  })

  it('never reopens a settled step when a replay reports it again', () => {
    const records = new StepRecords()
    const sleep = { name: 'Nap', kind: 'sleep', index: 0 }
    records.write(said({ t: 'wait-start', ...sleep, until: 50, at: 1 }))
    records.write(said({ t: 'wait-end', ...sleep, at: 2 }))
    // The platform runs the code from the top again: the same sleep is reported again, a run later.
    records.write(said({ t: 'wait-start', ...sleep, until: 50, at: 3 }, { codeAt: 3 }))
    records.write(said({ t: 'wait-end', ...sleep, at: 4 }, { codeAt: 3 }))
    expect(steps(records)).toHaveLength(1)
    expect(steps(records)[0]).toMatchObject({
      kind: 'sleep',
      status: 'complete',
      end: new Date(2).toISOString(),
    })
  })

  it('keeps a failed step failed when a replay reports its failure again or a late retry lands', () => {
    const records = new StepRecords()
    const error = { name: 'Error', message: 'gave up' }
    records.write(said(start(1)))
    records.write(said(end(2, { status: 'errored', error })))
    records.write(said(end(3, { status: 'retrying', error: BOOM })))
    records.write(said(end(2, { status: 'errored', error }), { codeAt: 5 }))
    expect(steps(records)[0]).toMatchObject({
      status: 'errored',
      error,
      end: new Date(2).toISOString(),
    })
  })

  it('lists no steps for a run that has only been created', () => {
    const records = new StepRecords()
    records.write(said({ t: 'created', at: 1 }))
    expect(records.read('i-1')).toEqual({ steps: [] })
  })

  it('maps the kinds of a run’s waits, and numbers each step from 1', () => {
    const records = new StepRecords()
    records.write(said({ t: 'wait-start', ...ref('Approve', 'event'), until: 500, at: 1 }))
    records.write(said({ t: 'mark', what: 'start', ...ref('Tidy', 'inline'), at: 2 }))
    records.write(said({ t: 'mark', what: 'end', ...ref('Tidy', 'inline'), at: 3 }))
    const read = steps(records)
    expect(read.map((s) => [s.name, s.kind, s.index, s.status])).toEqual([
      ['Approve', 'waitForEvent', 1, 'waiting'],
      ['Tidy', 'inline', 1, 'complete'],
    ])
    // An inline node is not a step of the platform's: it has no tries.
    expect(read[1]!.attempts).toBeUndefined()
  })

  it('closes the inline step a failed run stopped in at once, with the run’s error', () => {
    const records = new StepRecords()
    records.write(said({ t: 'run-start', at: 1 }))
    records.write(said({ t: 'mark', what: 'start', ...ref('Tidy', 'inline'), at: 2 }))
    records.write(said({ t: 'run-end', status: 'errored', error: BOOM, at: 3 }))
    expect(steps(records)[0]).toMatchObject({ kind: 'inline', status: 'errored', error: BOOM })
  })

  it('keeps the first 500 steps of an instance and says the rest are missing', () => {
    const records = new StepRecords()
    for (let n = 0; n < MAX_STEPS + 100; n++) records.write(said(end(n + 1, {}, 1, `s${n}`)))
    const read = records.read('i-1')
    expect(read.steps).toHaveLength(MAX_STEPS)
    expect(read.steps[0]!.name).toBe('s0')
    expect(read.incomplete).toBe(true)
  })

  it('keeps the newest 20 instances; a dropped one reads as incomplete', () => {
    const records = new StepRecords()
    for (let n = 1; n <= MAX_INSTANCES + 1; n++) records.write(said(end(n), { runId: `i-${n}` }))
    expect(records.read('i-1')).toEqual({ steps: [], incomplete: true })
    expect(steps(records, `i-${MAX_INSTANCES + 1}`)).toHaveLength(1)
    expect(steps(records, 'i-2')).toHaveLength(1)
    // Heard of again: it starts over, marked as missing its earlier steps.
    records.write(said(end(50), { runId: 'i-1' }))
    expect(records.read('i-1').incomplete).toBe(true)
    expect(records.read('never')).toEqual({ steps: [] })
  })

  it('keeps steps’ states, not their output, past the byte budget', () => {
    const records = new StepRecords()
    const big = JSON.stringify('x'.repeat(7_000))
    for (let n = 0; n < 400; n++) {
      records.write(said(end(n + 1, { output: big }, 1, `s${n}`)))
    }
    const read = steps(records)
    expect(read).toHaveLength(400)
    expect(read.every((step) => step.status === 'complete')).toBe(true)
    expect(read.at(-1)!.output).toBeUndefined()
    expect(read[0]!.output).toBe('x'.repeat(7_000))
  })

  // Forged lines full of errors, for one instance, must not grow past the budget.
  it('keeps errors out past the byte budget too', () => {
    const records = new StepRecords()
    const error = { name: 'Error', message: 'e'.repeat(2_000) }
    for (let n = 0; n < MAX_STEPS; n++) {
      for (let attempt = 1; attempt <= 5; attempt++) {
        records.write(said(end(n + 1, { status: 'retrying', error }, attempt, `s${n}`)))
      }
    }
    const read = steps(records)
    expect(JSON.stringify(read).length).toBeLessThan(MAX_BYTES * 2)
    expect(read.at(-1)!.attempts?.every((a) => a.error === undefined)).toBe(true)
  })

  it('marks an output the entry cut, and one that no longer parses is kept as text', () => {
    const records = new StepRecords()
    records.write(said(end(1, { output: '{"a":1}' }, 1, 'cutOnly'), { cut: true }))
    records.write(said(end(2, { output: '{"a":"xxx' }, 1, 'unparsed'), { cut: true }))
    records.write(said(end(3, { output: '{"a":1}' }, 1, 'whole')))
    const byName = Object.fromEntries(steps(records).map((s) => [s.name, s]))
    expect(byName['cutOnly']).toMatchObject({ output: { a: 1 }, outputTruncated: true })
    expect(byName['unparsed']).toMatchObject({ output: '{"a":"xxx', outputTruncated: true })
    expect(byName['whole']!.outputTruncated).toBeUndefined()
  })
})

describe('stepToken', () => {
  it('is random and hex', () => {
    expect(stepToken()).toMatch(/^[0-9a-f]{32}$/)
    expect(stepToken()).not.toBe(stepToken())
  })
})

describe('stepsFromLines', () => {
  it('reads one instance from mixed output, skipping other lines', () => {
    const lines = [
      'hello',
      lineOf(said(start(1))),
      lineOf(said(start(1, 1, 'Other'), { runId: 'i-2' })),
      lineOf(said(start(1, 1, 'Forged')), stepMarker('forged')),
      lineOf(said(end(2))),
    ]
    const read = stepsFromLines(lines, marker, 'i-1')
    expect(read.steps.map((step) => [step.name, step.status])).toEqual([['Fetch', 'complete']])
  })
})
