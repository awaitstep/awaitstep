import { describe, it, expect } from 'vitest'
import type { TestSession } from '../../api-client'
import { SCHEDULE_RETRY_MS, scheduleControl, scheduleWake } from '../session-schedules'
import { formatClock } from '../session-log'

const FIRST = '2026-12-06T09:00:00.000Z'
const SECOND = '2026-12-06T09:01:00.000Z'
const at = (iso: string) => Date.parse(iso)

function session(overrides: Partial<TestSession> = {}): TestSession {
  return {
    id: 's-1',
    workflowId: 'wf-1',
    versionId: 'v-1',
    runtime: 'node',
    status: 'running',
    error: null,
    createdAt: '2026-12-06T08:00:00.000Z',
    lastUsedAt: '2026-12-06T08:00:00.000Z',
    files: null,
    capabilities: { steps: true, terminate: true, schedules: true },
    schedules: { running: false, upcoming: [] },
    ...overrides,
  }
}

const on = { running: true, upcoming: [FIRST, SECOND] }

describe('scheduleControl', () => {
  it.each([
    ['no session', null],
    ['a stopped session', session({ status: 'stopped' })],
    ['a starting session', session({ status: 'starting' })],
    ['code without schedules', session({ schedules: null })],
    ['a runner that can’t fire them', session({ capabilities: { steps: true, terminate: true } })],
  ])('shows nothing for %s', (_label, value) => {
    expect(scheduleControl(value, 0)).toBeNull()
  })

  it('offers Start while off', () => {
    expect(scheduleControl(session(), 0)).toEqual({
      running: false,
      label: 'Start schedule',
      next: null,
    })
  })

  it('offers Stop while on, with the next run by this clock', () => {
    const value = session({ schedules: on })
    expect(scheduleControl(value, at(FIRST) - 1)?.next).toBe(`Next run ${formatClock(FIRST)}`)
    // Past the first fire, the next one shows without asking the server.
    expect(scheduleControl(value, at(FIRST) + 1)).toEqual({
      running: true,
      label: 'Stop schedule',
      next: `Next run ${formatClock(SECOND)}`,
    })
  })
})

describe('scheduleWake', () => {
  it('wakes just after the next fire, and reads again after the last one it knows', () => {
    expect(scheduleWake(on, at(FIRST) - 60_000)).toEqual({ delay: 61_000, refetch: false })
    expect(scheduleWake(on, at(FIRST) + 1)).toEqual({
      delay: at(SECOND) - at(FIRST) - 1 + 1_000,
      refetch: true,
    })
  })

  it('keeps asking every 30 s while the fires are used up (a failed or skewed read)', () => {
    expect(scheduleWake(on, at(SECOND) + 1)).toEqual({ delay: SCHEDULE_RETRY_MS, refetch: true })
  })

  it('sleeps while off', () => {
    expect(scheduleWake({ running: false, upcoming: [] }, 0)).toBeNull()
    expect(scheduleWake(null, 0)).toBeNull()
  })
})
