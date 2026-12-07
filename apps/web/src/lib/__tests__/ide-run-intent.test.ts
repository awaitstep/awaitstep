import { describe, expect, it } from 'vitest'
import type { TestSession } from '../api-client'
import { runIntent, sessionCommands, type RunIntentInput } from '../ide/run-intent'

function session(status: TestSession['status'] = 'running'): TestSession {
  return {
    id: 's1',
    workflowId: 'wf',
    versionId: 'v1',
    runtime: 'sandbox',
    status,
    error: null,
    createdAt: '2026-11-05T14:00:00.000Z',
    lastUsedAt: '2026-11-05T14:00:00.000Z',
    files: {},
  }
}

function input(overrides: Partial<RunIntentInput> = {}): RunIntentInput {
  return {
    hasVersion: true,
    isStep: false,
    session: null,
    starting: false,
    stopping: false,
    triggering: false,
    behind: false,
    unsavedCount: 0,
    ...overrides,
  }
}

describe('runIntent', () => {
  it('quick-tests a step file whatever the session is doing', () => {
    for (const s of [null, session(), session('starting')]) {
      expect(runIntent(input({ isStep: true, session: s, unsavedCount: 3 }))).toEqual({
        kind: 'quickTest',
        label: 'Quick test step',
        needsSave: false,
      })
    }
  })

  it.each([
    ['no session', input(), 'startAndTrigger'],
    ['a stopped session', input({ session: session('stopped') }), 'startAndTrigger'],
    ['a failed session', input({ session: session('failed') }), 'startAndTrigger'],
    ['a running session that is up to date', input({ session: session() }), 'trigger'],
    [
      'a running session that is behind',
      input({ session: session(), behind: true }),
      'restartAndTrigger',
    ],
  ])('picks the run action for %s', (_name, intent, kind) => {
    expect(runIntent(intent).kind).toBe(kind)
  })

  it('asks to save only when it will (re)start the session', () => {
    expect(runIntent(input({ unsavedCount: 2 })).needsSave).toBe(true)
    expect(runIntent(input({ session: session(), behind: true, unsavedCount: 2 })).needsSave).toBe(
      true,
    )
    // A running session cannot hold unsaved files, so triggering it asks too.
    expect(runIntent(input({ session: session(), unsavedCount: 2 }))).toMatchObject({
      kind: 'trigger',
      needsSave: true,
    })
    expect(runIntent(input({ session: session(), unsavedCount: 0 })).needsSave).toBe(false)
  })

  it.each([
    ['a start in flight', input({ starting: true }), 'Starting…'],
    ['a session still starting', input({ session: session('starting') }), 'Starting…'],
    ['a stop in flight', input({ session: session(), stopping: true }), 'Stopping…'],
    [
      'a trigger in flight, so holding the key runs the workflow once',
      input({ session: session(), triggering: true }),
      'Running…',
    ],
  ])('is disabled during %s', (_name, intent, label) => {
    expect(runIntent(intent)).toMatchObject({ kind: 'busy', label })
  })
})

describe('sessionCommands', () => {
  const idle = { starting: false, stopping: false, triggering: false }

  it.each([
    ['nothing running', null, idle, { canStart: true, canStop: false, canTrigger: false }],
    ['a stopped session', session('stopped'), idle, { canStart: true, canStop: false }],
    ['a running session', session(), idle, { canStart: false, canStop: true, canTrigger: true }],
    ['a starting session', session('starting'), idle, { canStop: true, canTrigger: false }],
    ['a start in flight', null, { ...idle, starting: true }, { canStart: false }],
    ['a stop in flight with no session', null, { ...idle, stopping: true }, { canStart: false }],
    [
      'a stop in flight',
      session(),
      { ...idle, stopping: true },
      { canStop: false, canTrigger: false },
    ],
    ['a trigger in flight', session(), { ...idle, triggering: true }, { canTrigger: false }],
  ])('offers the right commands with %s', (_name, current, flight, expected) => {
    expect(sessionCommands(current, flight)).toMatchObject(expected)
  })
})

describe('with no saved version', () => {
  it('Run only says a version is needed, whatever the file or session', () => {
    expect(runIntent(input({ hasVersion: false }))).toEqual({
      kind: 'noVersion',
      label: 'Save a version first',
      needsSave: false,
    })
    expect(runIntent(input({ hasVersion: false, isStep: true, unsavedCount: 3 })).kind).toBe(
      'noVersion',
    )
  })

  it('offers no session start or trigger, but a running session can still be stopped', () => {
    const idle = { starting: false, stopping: false, triggering: false }
    expect(sessionCommands(null, idle, false)).toMatchObject({ canStart: false, canTrigger: false })
    expect(sessionCommands(session(), idle, false).canStop).toBe(true)
  })
})
