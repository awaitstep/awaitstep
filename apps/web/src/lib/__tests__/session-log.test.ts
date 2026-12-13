import { describe, it, expect } from 'vitest'
import type { TestSession } from '../api-client'
import {
  MAX_TRIGGER_PAYLOAD_BYTES,
  canTrigger,
  parseTriggerPayload,
  runAction,
  responseLine,
  instanceLine,
  isFinalInstanceStatus,
  scheduledInstanceId,
  triggeredInstanceId,
} from '../ide/session-log'

const IDLE = { starting: false, stopping: false }

function session(overrides: Partial<TestSession> = {}): TestSession {
  return {
    id: 's-1',
    workflowId: 'wf-1',
    versionId: 'v-1',
    runtime: 'node',
    status: 'running',
    error: null,
    createdAt: '2026-10-20T00:00:00.000Z',
    lastUsedAt: '2026-10-20T00:00:00.000Z',
    files: null,
    ...overrides,
  }
}

describe('runAction', () => {
  it('offers to start when there is no session', () => {
    expect(runAction(null, IDLE)).toMatchObject({ kind: 'start', label: 'Start' })
  })

  it('offers to stop a running session', () => {
    expect(runAction(session(), IDLE)).toMatchObject({ kind: 'stop' })
  })

  it('offers Cancel, not Start, while a session is starting', () => {
    // Pressing Start again here is how a user ends up with two sessions.
    expect(runAction(session({ status: 'starting' }), IDLE)).toMatchObject({
      kind: 'cancel',
      label: 'Cancel',
    })
  })

  it('still offers Cancel when the start request returned and the poll is in flight', () => {
    expect(
      runAction(session({ status: 'starting' }), { starting: true, stopping: false }),
    ).toMatchObject({ kind: 'cancel' })
  })

  it('offers to start again once a session has finished', () => {
    for (const status of ['stopped', 'failed'] as const) {
      expect(runAction(session({ status }), IDLE), status).toMatchObject({ kind: 'start' })
    }
  })

  it('is busy while a start or stop is in flight', () => {
    expect(runAction(session(), { starting: true, stopping: false })).toMatchObject({
      kind: 'busy',
      label: 'Starting…',
    })
    expect(runAction(session(), { starting: false, stopping: true })).toMatchObject({
      kind: 'busy',
      label: 'Stopping…',
    })
  })
})

describe('canTrigger', () => {
  it('allows a trigger only while a session is running', () => {
    expect(canTrigger(session())).toBe(true)
    expect(canTrigger(session({ status: 'starting' }))).toBe(false)
    expect(canTrigger(session({ status: 'stopped' }))).toBe(false)
    expect(canTrigger(null)).toBe(false)
  })
})

describe('parseTriggerPayload', () => {
  it('treats empty text as an empty object and parses valid JSON', () => {
    expect(parseTriggerPayload('  ')).toEqual({ ok: true, value: {} })
    expect(parseTriggerPayload('{"a":1}')).toEqual({ ok: true, value: { a: 1 } })
  })

  it('refuses text that is not JSON', () => {
    expect(parseTriggerPayload('{oops')).toEqual({ ok: false, error: 'Not valid JSON' })
  })

  it('refuses a payload over the limit, naming the limit and the size', () => {
    const big = JSON.stringify({ blob: 'x'.repeat(120 * 1024) })
    const result = parseTriggerPayload(big)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toContain('Payload must be under 100 KB')
      expect(result.error).toMatch(/12\d KB/)
    }
  })

  it('accepts a payload just under the limit, measuring the compact form as the server does', () => {
    const fits = JSON.stringify({ blob: 'x'.repeat(MAX_TRIGGER_PAYLOAD_BYTES - 20) })
    expect(parseTriggerPayload(fits).ok).toBe(true)
    const spaced = `{ "a" :${' '.repeat(MAX_TRIGGER_PAYLOAD_BYTES * 2)}1 }`
    expect(parseTriggerPayload(spaced).ok).toBe(true)
  })
})

describe('responseLine', () => {
  it.each([
    [{ status: 200, body: { ok: true } }, 'stdout', 'Response 200\n{\n  "ok": true\n}'],
    [
      { status: 500, body: { message: 'dayOfTheWeek is not defined' } },
      'stderr',
      'Response 500\n{\n  "message": "dayOfTheWeek is not defined"\n}',
    ],
    [{ status: 302, body: '' }, 'stderr', 'Response 302'],
  ])('puts %j in the output on %s', (result, stream, text) => {
    expect(responseLine(result, 1_000)).toEqual({ timestamp: 1_000, stream, text })
  })
})

describe('instanceLine', () => {
  it.each([
    [
      { status: 'complete', output: { n: 42 } },
      undefined,
      'stdout',
      'Run complete\n{\n  "n": 42\n}',
    ],
    [
      { status: 'errored', error: { name: 'Error', message: 'boom' } },
      'running',
      'stderr',
      'Run errored\nError: boom',
    ],
    [{ status: 'errored', error: 'plain' }, undefined, 'stderr', 'Run errored\nplain'],
    [{ status: 'terminated' }, 'waiting', 'stdout', 'Run terminated'],
  ])('puts %j (after %s) in the output on %s', (body, previous, stream, text) => {
    expect(instanceLine(body, previous, 1_000)).toEqual({ timestamp: 1_000, stream, text })
  })

  it.each([
    [{ status: 'running' }, undefined],
    [{ status: 'queued' }, undefined],
    [{ status: 'unknown' }, undefined],
    [{}, undefined],
    // Already shown: a stream re-sends a status after reconnecting.
    [{ status: 'complete', output: 1 }, 'complete'],
  ])('adds no line for %j after %s', (body, previous) => {
    expect(instanceLine(body, previous, 1_000)).toBeNull()
  })

  it("does not show the local engine's step outputs", () => {
    const line = instanceLine(
      { status: 'complete', output: { ok: 1 }, __LOCAL_DEV_STEP_OUTPUTS: [1] } as never,
      undefined,
      1,
    )
    expect(line?.text).not.toContain('__LOCAL_DEV_STEP_OUTPUTS')
  })
})

describe('isFinalInstanceStatus', () => {
  it.each([
    ['complete', true],
    ['errored', true],
    ['terminated', true],
    ['waiting', false],
    ['running', false],
    [undefined, false],
  ])('%s → %s', (status, expected) => {
    expect(isFinalInstanceStatus(status)).toBe(expected)
  })
})

describe('triggeredInstanceId', () => {
  it.each([
    [{ status: 200, body: { instanceId: 'abc' } }, 'abc'],
    // A function's own answer can carry anything: only a 2xx with an id counts.
    [{ status: 500, body: { instanceId: 'abc' } }, null],
    [{ status: 200, body: { instanceId: '' } }, null],
    [{ status: 200, body: { instanceId: 7 } }, null],
    // One the stream would refuse is not followed, or it would be asked for again and again.
    [{ status: 200, body: { instanceId: 'has space' } }, null],
    [{ status: 200, body: { instanceId: 'x'.repeat(101) } }, null],
    [{ status: 200, body: 'instanceId' }, null],
    [{ status: 200, body: null }, null],
  ])('%j → %s', (result, expected) => {
    expect(triggeredInstanceId(result)).toBe(expected)
  })
})

describe('scheduledInstanceId', () => {
  const block = (body: string) => `Schedule UTC */1 * * * *\n${body}`
  it.each([
    ['a workflow run’s block', 'stdout', block('{\n  "instanceId": "abc"\n}'), 'abc'],
    ['a function’s result', 'stdout', block('{\n  "user": {}\n}'), null],
    ['a failed run', 'stderr', 'Schedule UTC */1 * * * * failed\n{"instanceId":"abc"}', null],
    ['a cut result', 'stdout', block('{\n  "instanceId": "abc"…'), null],
    ['an id the stream refuses', 'stdout', block('{"instanceId":"has space"}'), null],
    ['another line', 'stdout', '{"instanceId":"abc"}', null],
  ] as const)('%s → %s', (_name, stream, text, expected) => {
    expect(scheduledInstanceId({ stream, text })).toBe(expected)
  })
})
