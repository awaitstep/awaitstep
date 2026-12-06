import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RUN_NEVER_HEARD_MS, RUN_QUIET_MS, runMaintenance } from '../lib/maintenance.js'
import { mockDb, resetStore } from './helpers.js'

describe('the quiet runs job', () => {
  beforeEach(() => {
    resetStore()
    vi.restoreAllMocks()
  })

  it('marks runs whose tracker went quiet a week back, and ones never heard from an hour back', async () => {
    const mark = vi.spyOn(mockDb, 'markRunsNotHeardFrom')
    const now = new Date('2026-12-05T12:00:00.000Z')
    await runMaintenance(mockDb, now)
    expect(RUN_NEVER_HEARD_MS).toBe(60 * 60_000)
    expect(mark).toHaveBeenCalledWith(
      now.getTime() - RUN_QUIET_MS,
      '2026-12-05T11:00:00.000Z',
      '2026-12-05T12:00:00.000Z',
    )
  })
})
