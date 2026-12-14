import { describe, it, expect } from 'vitest'
import { testSessionLimitsFromEnv } from '../lib/test-session-env.js'
import { resolveTestSessionLimits, containerInactivityMs } from '../lib/test-session-policy.js'

describe('testSessionLimitsFromEnv', () => {
  it('reads nothing from an empty environment', () => {
    expect(testSessionLimitsFromEnv({})).toEqual({
      idleMs: undefined,
      maxLifetimeMs: undefined,
      startTimeoutMs: undefined,
      maxConcurrentPerUser: undefined,
      maxConcurrentTotal: undefined,
      maxPerWindowPerProject: undefined,
    })
  })

  it('reads windows in minutes and caps as counts', () => {
    const limits = testSessionLimitsFromEnv({
      TEST_SESSION_IDLE_MINUTES: '15',
      TEST_SESSION_MAX_MINUTES: '45',
      TEST_SESSION_MAX_PER_USER: '3',
      TEST_SESSION_MAX_TOTAL: '20',
    })
    expect(limits.idleMs).toBe(15 * 60_000)
    expect(limits.maxLifetimeMs).toBe(45 * 60_000)
    expect(limits.maxConcurrentPerUser).toBe(3)
    expect(limits.maxConcurrentTotal).toBe(20)
  })

  it.each(['false', 'FALSE', 'False', '0', 'no', 'off', ' off '])(
    'treats %s as the kill switch',
    (value) => {
      // Leaving sessions running because of the spelling is the expensive
      // way to be wrong.
      const limits = testSessionLimitsFromEnv({ ENABLE_TEST_SESSIONS: value })
      expect(limits.maxConcurrentPerUser).toBe(0)
      expect(limits.maxConcurrentTotal).toBe(0)
      expect(limits.maxPerWindowPerProject).toBe(0)
    },
  )

  it('leaves sessions on for anything that is not a negative', () => {
    for (const value of ['true', '1', 'yes', undefined]) {
      const limits = testSessionLimitsFromEnv(
        value === undefined ? {} : { ENABLE_TEST_SESSIONS: value },
      )
      expect(limits.maxConcurrentPerUser, String(value)).toBeUndefined()
    }
  })

  it('ignores values that are not numbers', () => {
    expect(
      testSessionLimitsFromEnv({ TEST_SESSION_IDLE_MINUTES: 'soon', TEST_SESSION_MAX_TOTAL: '' })
        .idleMs,
    ).toBeUndefined()
  })
})

describe('containerInactivityMs', () => {
  it('is the idle window and one turn of the reaper, whatever the other limits are', () => {
    // Shorter, and a container stops behind a live session; much longer, and
    // one nothing stops is paid for after its session has ended.
    const limits = resolveTestSessionLimits({ idleMs: 15 * 60_000, maxLifetimeMs: 120 * 60_000 })
    expect(containerInactivityMs(limits)).toBe(16 * 60_000)
    expect(containerInactivityMs(resolveTestSessionLimits())).toBe(6 * 60_000)
  })
})
