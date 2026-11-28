import { describe, expect, it } from 'vitest'
import { TEST_STEP_ERROR_LIMIT } from '@awaitstep/codegen'
import {
  MAX_ATTEMPTS,
  MAX_BYTES,
  MAX_INSTANCES,
  MAX_NAME,
  MAX_MARKER_LINE,
  MAX_STEPS,
  parseStepMarker,
  stepMarker,
  StepRecords,
  stepsFromLines,
  stepToken,
  type StepEvent,
} from '../../test-sessions/step-records.js'

const marker = stepMarker('sess-1')
const event = (over: Partial<StepEvent> = {}): StepEvent => ({
  instanceId: 'i-1',
  name: 'Fetch',
  kind: 'do',
  index: 1,
  event: 'attempt',
  at: 1_000,
  attempt: 1,
  ...over,
})
const line = (value: unknown) => `${marker}${JSON.stringify(value)}`

describe('parseStepMarker', () => {
  it('reads a well-formed line, also after what the runtime puts before it', () => {
    expect(parseStepMarker(line(event()), marker)).toEqual(event())
    expect(parseStepMarker(`[wrangler:info] ${line(event())}`, marker)).toEqual(event())
  })

  it.each([
    ['another session’s marker', `${stepMarker('sess-2')}${JSON.stringify(event())}`],
    ['no marker', JSON.stringify(event())],
    ['not JSON', `${marker}{nope`],
    ['an array', line([event()])],
    ['an unknown kind', line({ ...event(), kind: 'rollback' })],
    ['an unknown event', line({ ...event(), event: 'paused' })],
    ['no instance', line({ ...event(), instanceId: '' })],
    ['a zero index', line({ ...event(), index: 0 })],
    ['a fractional attempt', line({ ...event(), attempt: 1.5 })],
    ['a malformed error', line({ ...event(), error: { message: 1 } })],
    // A `Date` cannot hold it: reading the record would throw.
    ['a time out of range', line({ ...event(), at: 1e300 })],
    ['an instance id the API would not take', line({ ...event(), instanceId: 'i'.repeat(101) })],
    ['an oversize line', line({ ...event(), output: 'x'.repeat(MAX_MARKER_LINE) })],
  ])('rejects %s', (_label, text) => {
    expect(parseStepMarker(text, marker)).toBeNull()
  })
})

it('holds a line it did not write to the entry’s limits', () => {
  const parsed = parseStepMarker(
    line({
      ...event(),
      name: 'n'.repeat(5_000),
      error: { name: 'E'.repeat(5_000), message: 'm'.repeat(40_000) },
    }),
    marker,
  )!
  expect(parsed.name).toHaveLength(MAX_NAME)
  expect(parsed.error!.name).toHaveLength(100)
  expect(parsed.error!.message.length).toBeLessThanOrEqual(TEST_STEP_ERROR_LIMIT + 1)
})

describe('StepRecords', () => {
  it('records retries with their errors, then the finish', () => {
    const records = new StepRecords()
    const boom = { name: 'Error', message: 'boom' }
    records.write(event({ attempt: 1, at: 1 }))
    records.write(event({ event: 'attemptFailed', attempt: 1, at: 2, error: boom }))
    records.write(event({ attempt: 2, at: 3 }))
    records.write(event({ event: 'attemptFailed', attempt: 2, at: 4, error: boom }))
    records.write(event({ attempt: 3, at: 5 }))
    records.write(event({ event: 'done', attempt: undefined, at: 6, output: { ok: 1 } }))
    const [step] = records.read('i-1').steps
    expect(step).toMatchObject({ status: 'complete', attemptCount: 3, output: { ok: 1 } })
    expect(step!.error).toBeUndefined()
    expect(step!.attempts!.map((a) => a.error?.message)).toEqual(['boom', 'boom', undefined])
  })

  it('never reopens a settled step when a replay reports it again', () => {
    const records = new StepRecords()
    records.write(event({ kind: 'sleep', event: 'waiting', attempt: undefined, at: 1 }))
    records.write(event({ kind: 'sleep', event: 'done', attempt: undefined, at: 2 }))
    // The engine replays `run`: the same sleep is called again.
    records.write(event({ kind: 'sleep', event: 'waiting', attempt: undefined, at: 3 }))
    records.write(event({ kind: 'sleep', event: 'done', attempt: undefined, at: 4 }))
    const [step] = records.read('i-1').steps
    expect(step).toMatchObject({ status: 'complete', end: new Date(2).toISOString() })
  })

  it('keeps a failed step failed', () => {
    const records = new StepRecords()
    const error = { name: 'Error', message: 'gave up' }
    records.write(event({ event: 'failed', attempt: undefined, error }))
    records.write(event({ event: 'done', attempt: undefined }))
    expect(records.read('i-1').steps[0]).toMatchObject({ status: 'errored', error })
  })

  it('counts tries past the kept attempts', () => {
    const records = new StepRecords()
    for (let n = 1; n <= MAX_ATTEMPTS + 5; n++) records.write(event({ attempt: n }))
    const [step] = records.read('i-1').steps
    expect(step!.attemptCount).toBe(MAX_ATTEMPTS + 5)
    expect(step!.attempts).toHaveLength(MAX_ATTEMPTS)
  })

  it('keeps the first 500 steps of an instance and says the rest are missing', () => {
    const records = new StepRecords()
    for (let n = 1; n <= MAX_STEPS + 100; n++) records.write(event({ index: n }))
    const read = records.read('i-1')
    expect(read.steps).toHaveLength(MAX_STEPS)
    expect(read.incomplete).toBe(true)
  })

  it('keeps the newest 20 instances; a dropped one reads as incomplete', () => {
    const records = new StepRecords()
    for (let n = 1; n <= MAX_INSTANCES + 1; n++) records.write(event({ instanceId: `i-${n}` }))
    expect(records.read('i-1')).toEqual({ steps: [], incomplete: true })
    expect(records.read(`i-${MAX_INSTANCES + 1}`).steps).toHaveLength(1)
    expect(records.read('i-2').steps).toHaveLength(1)
    // Heard of again: it starts over, marked as missing its earlier steps.
    records.write(event({ instanceId: 'i-1', index: 2 }))
    expect(records.read('i-1').incomplete).toBe(true)
    expect(records.read('never')).toEqual({ steps: [] })
  })

  it('keeps steps’ states, not their output, past the byte budget', () => {
    const records = new StepRecords()
    const big = 'x'.repeat(7_000)
    for (let n = 1; n <= 400; n++) {
      records.write(event({ index: n, event: 'done', attempt: undefined, output: big }))
    }
    const steps = records.read('i-1').steps
    expect(steps).toHaveLength(400)
    expect(steps.every((step) => step.status === 'complete')).toBe(true)
    expect(steps.at(-1)!.output).toBeUndefined()
    expect(steps[0]!.output).toBe(big)
  })

  // Forged lines full of errors, for one instance, must not grow past the budget.
  it('keeps errors out past the byte budget too', () => {
    const records = new StepRecords()
    const error = { name: 'Error', message: 'e'.repeat(2_000) }
    for (let n = 1; n <= MAX_STEPS; n++) {
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        records.write(event({ index: n, event: 'attemptFailed', attempt, error }))
      }
    }
    const kept = JSON.stringify(records.read('i-1')).length
    expect(kept).toBeLessThan(MAX_BYTES * 2)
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
      line(event()),
      line(event({ instanceId: 'i-2' })),
      `${stepMarker('forged')}${JSON.stringify(event({ name: 'Forged' }))}`,
      line(event({ event: 'done', attempt: undefined })),
    ]
    const read = stepsFromLines(lines, marker, 'i-1')
    expect(read.steps.map((step) => [step.name, step.status])).toEqual([['Fetch', 'complete']])
  })
})
