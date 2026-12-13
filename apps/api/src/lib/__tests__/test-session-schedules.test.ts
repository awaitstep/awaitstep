import { describe, it, expect, vi } from 'vitest'
import {
  readSessionSchedules,
  scheduleFires,
  sessionSchedulesOf,
} from '../test-session-schedules.js'

const at = (iso: string) => Date.parse(iso)

describe('sessionSchedulesOf', () => {
  it('keeps each schedule once, UTC by default, and drops params', () => {
    expect(
      sessionSchedulesOf([
        '0 8 * * *',
        { cron: '0 8 * * *', params: { a: 1 } },
        { cron: '0 9 * * *', timezone: 'Europe/Berlin', params: { a: 2 } },
      ]),
    ).toEqual([
      { cron: '0 8 * * *', timezone: 'UTC' },
      { cron: '0 9 * * *', timezone: 'Europe/Berlin' },
    ])
  })
})

describe('readSessionSchedules', () => {
  it.each([
    [null, []],
    ['not json', []],
    ['{"cron":"* * * * *"}', []],
    [
      '[{"cron":"* * * * *","timezone":"UTC"},{"cron":1}]',
      [{ cron: '* * * * *', timezone: 'UTC' }],
    ],
  ])('reads %s', (stored, expected) => {
    expect(readSessionSchedules(stored)).toEqual(expected)
  })
})

describe('scheduleFires', () => {
  it('fires a zoned schedule at its own clock time', () => {
    // 09:00 in Berlin in winter is 08:00 UTC.
    const fires = scheduleFires(
      [{ cron: '0 9 * * *', timezone: 'Europe/Berlin' }],
      at('2026-12-06T07:30:00Z'),
      at('2026-12-08T00:00:00Z'),
    )
    expect(fires.map((fire) => new Date(fire.at).toISOString())).toEqual([
      '2026-12-06T08:00:00.000Z',
      '2026-12-07T08:00:00.000Z',
    ])
  })

  it('merges schedules oldest first, stops at the end, and caps the count', () => {
    const from = at('2026-12-06T10:00:30Z')
    const fires = scheduleFires(
      [
        { cron: '*/2 * * * *', timezone: 'UTC' },
        { cron: '*/3 * * * *', timezone: 'UTC' },
      ],
      from,
      at('2026-12-06T10:06:00Z'),
    )
    expect(fires.map((fire) => `${new Date(fire.at).getUTCMinutes()} ${fire.cron}`)).toEqual([
      '2 */2 * * * *',
      '3 */3 * * * *',
      '4 */2 * * * *',
      '6 */2 * * * *',
      '6 */3 * * * *',
    ])
    expect(
      scheduleFires([{ cron: '* * * * *', timezone: 'UTC' }], from, from + 86_400_000, 5),
    ).toHaveLength(5)
  })

  it('skips a schedule that does not parse', () => {
    expect(scheduleFires([{ cron: 'nonsense', timezone: 'UTC' }], 0, 86_400_000)).toEqual([])
  })
})

describe('scheduleFires work', () => {
  it('stops at the cap however many schedules there are', async () => {
    const ir = await import('@awaitstep/ir')
    const spy = vi.spyOn(ir, 'nextAfter')
    const many = Array.from({ length: 25 }, (_, i) => ({ cron: `${i} * * * *`, timezone: 'UTC' }))
    const fires = scheduleFires(many, 0, 86_400_000 * 30, 100)
    expect(fires).toHaveLength(100)
    expect(spy).toHaveBeenCalled()
    expect(spy.mock.calls.length).toBeLessThanOrEqual(100 + 25)
    spy.mockRestore()
  })
})
