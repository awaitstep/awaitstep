import { describe, expect, it } from 'vitest'
import { scheduleProblems } from '../schedule-problems'

describe('scheduleProblems', () => {
  it('puts input problems on their row without the schedule number', () => {
    const result = scheduleProblems(
      [
        { path: 'trigger.schedules.1.params.email', message: 'Schedule 2: its runs need "email"' },
        {
          path: 'trigger.schedules.1.params',
          message: 'Schedule 2: its inputs: expected a JSON object',
        },
      ],
      2,
      () => false,
    )
    expect(result.paramProblems).toEqual([
      [],
      ['Runs need "email"', 'Inputs: expected a JSON object'],
    ])
    expect(result.listed).toEqual([])
  })

  it('lists a cron problem only when its row does not show it', () => {
    const problems = [
      { path: 'trigger.schedules.0', message: 'Schedule 1: bad cron' },
      { path: 'trigger.schedules.1', message: 'Schedule 2: "0 9 * * *" is listed twice' },
    ]
    const result = scheduleProblems(problems, 2, (index) => index === 0)
    expect(result.listed).toEqual([problems[1]])
  })
})
