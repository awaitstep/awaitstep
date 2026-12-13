import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  RUN_NEVER_HEARD_MS,
  RUN_QUIET_MS,
  maintenanceOptionsFromEnv,
  purgeOldRuns,
  runMaintenance,
} from '../lib/maintenance.js'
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

describe('the run purge', () => {
  beforeEach(() => {
    resetStore()
    vi.restoreAllMocks()
  })

  const now = new Date('2026-12-05T12:00:00.000Z')

  it('deletes runs recorded more than 90 days back, a batch at a time until none is left', async () => {
    const purge = vi
      .spyOn(mockDb, 'purgeRuns')
      .mockResolvedValueOnce(100)
      .mockResolvedValueOnce(100)
      .mockResolvedValueOnce(40)
    await runMaintenance(mockDb, now)
    expect(purge.mock.calls).toEqual([
      ['2026-09-06T12:00:00.000Z', 100, 0],
      ['2026-09-06T12:00:00.000Z', 100, 0],
      ['2026-09-06T12:00:00.000Z', 100, 0],
    ])
  })

  it('stops for the hour after its share of batches, however many runs are left', async () => {
    const purge = vi.spyOn(mockDb, 'purgeRuns').mockResolvedValue(100)
    expect(await purgeOldRuns(mockDb, now)).toBe(20_000)
    expect(purge).toHaveBeenCalledTimes(200)
  })

  it('goes on a run at a time when a batch is more than one statement may delete', async () => {
    const purge = vi
      .spyOn(mockDb, 'purgeRuns')
      .mockRejectedValueOnce(new Error('too many rows'))
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
    expect(await purgeOldRuns(mockDb, now)).toBe(1)
    expect(purge.mock.calls.map(([, limit]) => limit)).toEqual([100, 1, 1])
  })

  // Batches go oldest first: the same run would be first every hour, and nothing after it would go.
  it('passes over a run that cannot be deleted, deletes the rest, and says so', async () => {
    const purge = vi
      .spyOn(mockDb, 'purgeRuns')
      .mockRejectedValueOnce(new Error('too many rows'))
      .mockRejectedValueOnce(new Error('too many rows'))
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
    await expect(purgeOldRuns(mockDb, now)).rejects.toThrow(
      '1 old run(s) could not be deleted (1 were)',
    )
    expect(purge.mock.calls.map(([, limit, skip]) => [limit, skip])).toEqual([
      [100, 0],
      [1, 0],
      [1, 1],
      [1, 1],
    ])
  })

  it.each([
    ['30', '2026-11-05T12:00:00.000Z'],
    [undefined, '2026-09-06T12:00:00.000Z'],
    ['', '2026-09-06T12:00:00.000Z'],
    ['-5', '2026-09-06T12:00:00.000Z'],
    ['soon', '2026-09-06T12:00:00.000Z'],
  ])(
    'keeps runs for RUN_RETENTION_DAYS=%s days, or 90 when that is no number',
    async (days, before) => {
      const purge = vi.spyOn(mockDb, 'purgeRuns').mockResolvedValue(0)
      await runMaintenance(
        mockDb,
        now,
        undefined,
        maintenanceOptionsFromEnv({ RUN_RETENTION_DAYS: days }),
      )
      expect(purge).toHaveBeenCalledWith(before, 100, 0)
    },
  )

  it('reads a retention a Worker gave as a number', () => {
    const env = { RUN_RETENTION_DAYS: 30 } as unknown as Record<string, string | undefined>
    expect(maintenanceOptionsFromEnv(env)).toEqual({ runRetentionDays: 30 })
  })

  it('deletes nothing when RUN_RETENTION_DAYS is 0', async () => {
    const purge = vi.spyOn(mockDb, 'purgeRuns')
    await runMaintenance(
      mockDb,
      now,
      undefined,
      maintenanceOptionsFromEnv({ RUN_RETENTION_DAYS: '0' }),
    )
    expect(purge).not.toHaveBeenCalled()
  })
})
