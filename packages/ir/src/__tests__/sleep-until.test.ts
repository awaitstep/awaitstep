import { describe, expect, it } from 'vitest'
import { isSleepUntilTimestamp } from '../sleep-until.js'

describe('isSleepUntilTimestamp', () => {
  it.each([
    ['what the canvas writes', '2026-06-01T09:30:00.000Z'],
    ['seconds, no fraction', '2026-06-01T09:30:00Z'],
    ['no seconds', '2026-06-01T09:30Z'],
    ['an offset', '2026-06-01T09:30:00+02:00'],
    ['a negative offset', '2026-06-01T09:30:00-05:30'],
    ['a leap day', '2028-02-29T00:00:00Z'],
    ['microseconds, as Python writes them', '2026-06-01T09:30:00.123456+00:00'],
    ['a space for the T', '2026-06-01 09:30:00Z'],
    ['an offset with no colon', '2026-06-01T09:30:00+0200'],
    ['a leap day in a year under 100', '0004-02-29T00:00:00Z'],
  ])('accepts %s', (_, value) => {
    expect(isSleepUntilTimestamp(value)).toBe(true)
  })

  it.each(['2026-06-01T09:30:00.123456+00:00', '2026-06-01 09:30:00Z', '2026-06-01T09:30:00+0200'])(
    'accepts only text new Date() reads: %s',
    (value) => {
      expect(Number.isNaN(new Date(value).getTime())).toBe(false)
    },
  )

  it.each([
    ['an expression', '{{trigger.at}}'],
    ['an expression inside text', '2026-06-01T{{trigger.time}}Z'],
    ['empty text', ''],
    ['no time zone', '2026-06-01T09:30:00'],
    ['a date with no time', '2026-06-01'],
    ['loose text Date.parse reads', 'June 1, 2026'],
    ['a day the month lacks', '2026-02-31T00:00:00Z'],
    ['February 29 outside a leap year', '2026-02-29T00:00:00Z'],
    ['month 13', '2026-13-01T00:00:00Z'],
    ['hour 24', '2026-06-01T24:00:00Z'],
    ['a lowercase z', '2026-06-01T09:30:00z'],
    ['surrounding spaces', ' 2026-06-01T09:30:00Z '],
    ['a number', 1780000000000],
    ['nothing', undefined],
  ])('refuses %s', (_, value) => {
    expect(isSleepUntilTimestamp(value)).toBe(false)
  })
})
