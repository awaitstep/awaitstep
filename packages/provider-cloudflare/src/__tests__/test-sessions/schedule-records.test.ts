import { describe, expect, it } from 'vitest'
import { logPageFromBuffers } from '../../test-sessions/log-page.js'
import {
  isScheduleLine,
  scheduleMarker,
  scheduleReportEntry,
  UNREADABLE_SCHEDULE_REPORT,
} from '../../test-sessions/schedule-records.js'
import { stepMarker } from '../../test-sessions/step-records.js'

const marker = scheduleMarker('t'.repeat(32))
const line = (report: unknown) => `${marker}${JSON.stringify(report)}`

describe('scheduleReportEntry', () => {
  it.each([
    [
      'a run with a result',
      { schedule: 'UTC 0 9 * * *', ok: true, output: '{\n  "instanceId": "i-1"\n}' },
      { stream: 'stdout', text: 'Schedule UTC 0 9 * * *\n{\n  "instanceId": "i-1"\n}' },
    ],
    [
      'a cut result',
      { schedule: 'UTC 0 9 * * *', ok: true, output: 'abc', cut: true },
      { stream: 'stdout', text: 'Schedule UTC 0 9 * * *\nabc…' },
    ],
    [
      'a run with nothing to show',
      { schedule: 'UTC 0 9 * * *', ok: true },
      { stream: 'stdout', text: 'Schedule UTC 0 9 * * *' },
    ],
    [
      'a failed run',
      { schedule: 'UTC 0 9 * * *', ok: false, error: { name: 'Error', message: 'boom' } },
      { stream: 'stderr', text: 'Schedule UTC 0 9 * * * failed\nError: boom' },
    ],
    [
      'a name with a line break, kept to one line',
      { schedule: 'UTC 0 9\n* * *', ok: true },
      { stream: 'stdout', text: 'Schedule UTC 0 9 * * *' },
    ],
  ])('shows %s', (_name, report, expected) => {
    expect(scheduleReportEntry(line(report), marker)).toEqual(expected)
  })

  it.each([
    ['another session’s marker', `${scheduleMarker('u'.repeat(32))}{"schedule":"x","ok":true}`],
    ['broken JSON', `${marker}{nope`],
    ['no schedule', line({ ok: true })],
    ['not an object', line(['x'])],
  ])('reads nothing from %s', (_name, text) => {
    expect(scheduleReportEntry(text, marker)).toBeNull()
  })
})

describe('the Sandbox log page with schedule reports', () => {
  const steps = stepMarker('t'.repeat(32))
  const stdout = [
    'hello',
    line({ schedule: 'UTC 0 9 * * *', ok: false, error: { message: 'boom' } }),
    `${marker}{nope`,
    `${steps}{}`,
    '',
  ].join('\n')

  it('shows a report as its block and a broken one as a fixed line, never the marker', () => {
    const lines = {
      skip: (text: string) => text.includes(steps),
      shape: (text: string) =>
        isScheduleLine(text, marker)
          ? (scheduleReportEntry(text, marker) ?? UNREADABLE_SCHEDULE_REPORT)
          : undefined,
    }
    const page = logPageFromBuffers({ stdout }, undefined, 5, lines)
    expect(page.entries).toEqual([
      { timestamp: 5, stream: 'stdout', text: 'hello' },
      { timestamp: 5, stream: 'stderr', text: 'Schedule UTC 0 9 * * * failed\nboom' },
      { timestamp: 5, ...UNREADABLE_SCHEDULE_REPORT },
    ])
    expect(page.cursor).toBe('3:0')
    expect(logPageFromBuffers({ stdout }, page.cursor, 6, lines).entries).toEqual([])
  })

  it('reads only the lines a page sends', () => {
    let read = 0
    const shape = () => {
      read++
      return undefined
    }
    logPageFromBuffers({ stdout }, '3:0', 5, { skip: (text) => text.includes(steps), shape })
    expect(read).toBe(0)
  })
})
