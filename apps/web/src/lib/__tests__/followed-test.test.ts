import { describe, expect, it } from 'vitest'
import type { AssistantAction } from '@awaitstep/ir'
import { followedTest, runStatus, testGoesOn, type FollowedRun } from '../assistant/followed-test'

const run: FollowedRun = { workflowId: 'wf', sessionId: 's', instanceId: 'run-1', done: false }
const ours = { id: 'run-1', done: false }

describe('how a followed run stands', () => {
  it.each([
    ['runs before anything is read of it', undefined, true, undefined, 'running'],
    ['waits', 'waiting', true, ours, 'waiting'],
    ['ended', 'complete', true, { id: 'run-1', done: true }, 'complete'],
    ['ended, and its session after it', 'errored', false, undefined, 'errored'],
    ['is over when its session stops under it', 'waiting', false, ours, null],
    ['is over when another run is followed', 'waiting', true, { id: 'run-2', done: false }, null],
    ['is over when the session does not know it', undefined, true, { ...ours, done: true }, null],
  ])('%s', (_name, seen, sessionRuns, streamed, status) => {
    expect(runStatus({ instanceId: 'run-1', seen, sessionRuns, streamed })).toBe(status)
  })
})

describe('whether Steppy’s test still holds the workflow', () => {
  it.each([
    ['holds it while it starts', { starting: true, run: null, status: null }, true],
    ['holds it while it runs', { starting: false, run, status: 'running' }, true],
    ['holds it while it waits for an event', { starting: false, run, status: 'waiting' }, true],
    ['lets go once it passed', { starting: false, run, status: 'complete' }, false],
    ['lets go once it failed', { starting: false, run, status: 'errored' }, false],
    ['lets go once it was ended', { starting: false, run, status: 'terminated' }, false],
    ['lets go once nothing more comes of it', { starting: false, run, status: null }, false],
    [
      'never holds it for a run that had ended',
      { starting: false, run: { ...run, done: true }, status: 'running' },
      false,
    ],
  ])('%s', (_name, input, holds) => {
    expect(testGoesOn(input)).toBe(holds)
  })

  it('follows only a test of the open workflow', () => {
    const action = {
      workflowId: 'other',
      result: { test: { sessionId: 's', instanceId: 'run-1', done: false, passed: false } },
    } as AssistantAction
    expect(followedTest(action, true, 'wf')).toBeNull()
    expect(followedTest({ ...action, workflowId: 'wf' }, true, 'wf')?.instanceId).toBe('run-1')
  })
})
