import { describe, expect, it } from 'vitest'
import { isDue, nextTimes, parseCron, scheduleTriggers, utcCrons } from '../index.js'

// Deploys in 2026: the zones' clock changes of 2026–2028 are read.
const NOW = Date.UTC(2026, 5, 1)

describe('utcCrons', () => {
  it.each([
    ['0 9 * * *', 'UTC', ['0 9 * * *']],
    // Winter UTC−5 and summer UTC−4: one trigger for both hours; the clock picks the right one.
    ['0 9 * * *', 'America/New_York', ['0 13,14 * * *']],
    ['0 9 * * *', 'Asia/Kolkata', ['30 3 * * *']],
    // 08:00 Sunday in Tokyo is 23:00 Saturday UTC (weekday 7).
    ['0 8 * * 1', 'Asia/Tokyo', ['0 23 * * 7']],
    // The 1st at 01:00 in Tokyo is the evening of the month's last day in UTC.
    ['0 1 1 * *', 'Asia/Tokyo', ['0 16 28-31 * *']],
    // 02:30 doesn't exist on the spring-forward day: that run fires at the jump, 07:00 UTC in March.
    ['30 2 * * *', 'America/New_York', ['30 6,7 * * *', '0 7 * 3 *']],
    // Every 30 minutes already fires at 07:00 UTC every day: the jump needs no trigger of its own.
    ['*/30 * * * *', 'America/New_York', ['0,30 * * * *']],
    ['*/30 9-17 * * 1-5', 'America/New_York', ['0,30 13-22 * * 1-5']],
    // Both day fields set means either: written out in full, they stay set after the shift.
    ['0 0 15 * 1-7', 'Asia/Tokyo', ['0 15 14 * 1-7']],
    ['0 0 1-31 * 2', 'Asia/Tokyo', ['0 15 1-31 * 1']],
  ])('turns %s in %s into %j', (cron, timezone, expected) => {
    expect(utcCrons({ cron, timezone }, NOW)).toEqual(expected)
  })

  it.each([
    ['0 9 * * *', 'America/New_York'],
    ['30 2 * * *', 'America/New_York'],
    ['0 1 * * MON-FRI', 'Europe/Amsterdam'],
    ['*/7 * * * *', 'Asia/Kolkata'],
    ['15 0 1,15 * *', 'Australia/Sydney'],
    ['0 23 L * *', 'Pacific/Auckland'],
    ['45 23 * * 2#3', 'America/Sao_Paulo'],
    ['0 2 * 3,11 SUN', 'Australia/Lord_Howe'],
    ['0 0 15 * 1-7', 'Asia/Tokyo'],
    ['0 0 1-31 * 2', 'Asia/Tokyo'],
    ['*/30 * * * *', 'America/New_York'],
    ['15,45 2 * * *', 'Europe/London'],
  ])('fires a UTC trigger every time %s in %s is due', { timeout: 20_000 }, (cron, timeZone) => {
    const triggers = utcCrons({ cron, timezone: timeZone }, NOW).map((text) => parseCron(text))
    // Thirteen months, or 1,500 runs for a schedule that runs often: both of each zone's clock
    // changes, without reading years of minutes.
    const until = NOW + 396 * 86_400_000
    const due: number[] = []
    for (let from = NOW - 1; due.length < 1_500;) {
      const [next] = nextTimes({ cron: parseCron(cron), timeZone }, from, 1)
      if (next === undefined || next >= until) break
      due.push((from = next))
    }
    expect(due.length).toBeGreaterThan(5)
    const missed = due.filter(
      (time) => !triggers.some((trigger) => isDue({ cron: trigger, timeZone: 'UTC' }, time)),
    )
    expect(missed.map((time) => new Date(time).toISOString())).toEqual([])
  })
})

describe('scheduleTriggers', () => {
  const newYork = (cron: string) => ({ cron, timezone: 'America/New_York' })

  it('gives a schedule outside UTC its own triggers while they add one trigger at most', () => {
    expect(
      scheduleTriggers([{ cron: '0 * * * *', timezone: 'UTC' }, newYork('0 9 * * *')], NOW),
    ).toEqual([['0 * * * *'], ['0 13,14 * * *']])
    // Its second trigger is one a UTC schedule has anyway.
    expect(
      scheduleTriggers([newYork('0 2 * * 2'), { cron: '0 7 * 3 *', timezone: 'UTC' }], NOW),
    ).toEqual([['0 6,7 * * 2', '0 7 * 3 *'], ['0 7 * 3 *']])
  })

  it('makes the schedules outside UTC share one trigger when theirs would add more', () => {
    expect(
      scheduleTriggers(
        [newYork('0 9 * * *'), newYork('0 17 * * 1-5'), { cron: '0 8 * * *', timezone: 'UTC' }],
        NOW,
      ),
    ).toEqual([['0 13,14,21,22 * * *'], ['0 13,14,21,22 * * *'], ['0 8 * * *']])
  })
})
