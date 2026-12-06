import { describe, expect, it } from 'vitest'
import { NO_WAY_TO_START_MESSAGE, type WorkflowTrigger } from '@awaitstep/ir'
import {
  addInput,
  defaultFromText,
  inputProblems,
  inputsSkeleton,
  numberFromText,
  problemsByTab,
  setHttp,
  setSchedules,
  updateInput,
} from '../trigger-edit'

const base: WorkflowTrigger = { inputs: [], http: { method: 'POST' } }

describe('trigger edits', () => {
  it('names new inputs so they never clash', () => {
    const twice = addInput(addInput(base))
    expect(twice.inputs.map((input) => input.name)).toEqual(['input', 'input2'])
  })

  it('drops the rules and default a new type cannot take, and keeps the rest', () => {
    const text: WorkflowTrigger = {
      inputs: [
        {
          name: 'a',
          type: 'string',
          minLength: 2,
          required: false,
          default: 'xx',
          format: 'email',
        },
      ],
    }
    expect(updateInput(text, 0, { type: 'integer' }).inputs[0]).toEqual({
      name: 'a',
      type: 'integer',
      required: false,
    })
  })

  it('removes a rule set to undefined rather than storing it', () => {
    const ruled: WorkflowTrigger = { inputs: [{ name: 'a', type: 'number', min: 1 }] }
    expect(updateInput(ruled, 0, { min: undefined }).inputs[0]).toEqual({
      name: 'a',
      type: 'number',
    })
  })

  it('turns HTTP off and back on as a POST, keeping inputs and schedules', () => {
    const full: WorkflowTrigger = {
      inputs: [{ name: 'a', type: 'string' }],
      http: { method: 'PUT' },
      schedules: ['0 9 * * *'],
    }
    const off = setHttp(full, false)
    expect(off).toEqual({ inputs: full.inputs, schedules: full.schedules })
    expect(setHttp(off, true).http).toEqual({ method: 'POST' })
  })

  it('removes the schedules key when the last schedule goes', () => {
    expect(setSchedules({ ...base, schedules: ['0 9 * * *'] }, [])).toEqual(base)
  })

  it('files each problem under the tab that fixes it', () => {
    const broken: WorkflowTrigger = {
      inputs: [{ name: 'my-x', type: 'string' }],
      schedules: ['nope'],
    }
    const grouped = problemsByTab(broken)
    expect(inputProblems(grouped.inputs, 0)).toHaveLength(1)
    expect(grouped.schedule).toHaveLength(1)
    expect(grouped.http).toEqual([])
  })

  it('files a trigger that starts nothing under HTTP, and nowhere once a schedule is added', () => {
    const off = setHttp(base, false)
    expect(problemsByTab(off).http.map((problem) => problem.message)).toEqual([
      NO_WAY_TO_START_MESSAGE,
    ])
    expect(problemsByTab(off).inputs).toEqual([])
    expect(problemsByTab(setSchedules(off, ['0 9 * * *'])).http).toEqual([])
  })

  it.each([
    ['', undefined],
    [' 5 ', 5],
    ['x', null],
  ])('reads %j as the rule value %s', (text, value) => {
    expect(numberFromText(text)).toBe(value)
  })

  it.each([
    ['string', 'hi', 'hi'],
    ['integer', '3', 3],
    ['boolean', 'true', true],
    ['integer', 'x', 'x'],
    ['string', '', undefined],
  ] as const)('reads a %s default typed as %j', (type, text, value) => {
    expect(defaultFromText(type, text)).toEqual(value)
  })
})

describe('inputsSkeleton', () => {
  it('lists each required input without a default, as a blank of its type', () => {
    expect(
      inputsSkeleton([
        { name: 'email', type: 'string', format: 'email' },
        { name: 'plan', type: 'string', enum: ['free', 'pro'] },
        { name: 'count', type: 'integer', min: 1 },
        { name: 'on', type: 'boolean' },
        { name: 'tags', type: 'array' },
        { name: 'meta', type: 'object', fields: [{ name: 'ok', type: 'boolean' }] },
        { name: 'note', type: 'string', required: false },
        { name: 'limit', type: 'integer', required: false, default: 10 },
      ]),
    ).toEqual({ email: '', plan: 'free', count: 1, on: false, tags: [], meta: { ok: false } })
  })
})
