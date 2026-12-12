import { afterEach, describe, expect, it, vi } from 'vitest'
import { RE2JS } from 're2js'
import {
  MAX_CALL_INPUTS,
  callInputsDataProblems,
  missingCallInputs,
  callInputProblems,
  callInputValues,
  callInputsInUse,
  inputsACallFills,
  type TriggerInput,
} from '../index.js'

// What a call sends, against what the called workflow's Trigger node takes.
const DECLARED: TriggerInput[] = [
  { name: 'email', type: 'string', format: 'email' },
  { name: 'plan', type: 'string', enum: ['free', 'pro'], required: false, default: 'free' },
  { name: 'seats', type: 'integer', min: 1 },
  { name: 'note', type: 'string', required: false },
  { name: 'tags', type: 'array', items: { type: 'string' }, required: false },
]

describe('callInputProblems', () => {
  it('passes a call that sends every required input, valid', () => {
    expect(callInputProblems({ email: 'a@b.co', seats: 2 }, DECLARED)).toEqual([])
  })

  it('flags each required input left out, and an empty one as left out', () => {
    expect(callInputProblems({ email: '' }, DECLARED)).toEqual([
      { name: 'email', kind: 'missing', message: 'Required' },
      { name: 'seats', kind: 'missing', message: 'Required' },
    ])
  })

  it('takes a default, or an optional input, as satisfied when left out', () => {
    const problems = callInputProblems({ email: 'a@b.co', seats: 1 }, DECLARED)
    expect(problems.map((p) => p.name)).not.toContain('plan')
    expect(problems.map((p) => p.name)).not.toContain('note')
  })

  it('flags a name the target does not take', () => {
    expect(callInputProblems({ email: 'a@b.co', seats: 1, colour: 'red' }, DECLARED)).toEqual([
      { name: 'colour', kind: 'unknown', message: 'Not an input it takes' },
    ])
  })

  it.each([
    ['a text that breaks its format', { email: 'not-an-email' }, 'email'],
    ['a value outside its allowed values', { plan: 'gold' }, 'plan'],
    ['a fraction for an integer', { seats: 1.5 }, 'seats'],
    ['a number under its minimum', { seats: 0 }, 'seats'],
    ['text for a number', { seats: '3' }, 'seats'],
    ['a list item of the wrong type', { tags: ['ok', 4] }, 'tags'],
    ['a number for text', { note: 12 }, 'note'],
  ])('flags %s', (_, sent, name) => {
    const values = { email: 'a@b.co', seats: 1, ...sent }
    const problems = callInputProblems(values, DECLARED)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatchObject({ name, kind: 'invalid' })
  })

  it('takes null as left out, as a request does', () => {
    expect(callInputProblems({ email: 'a@b.co', seats: 1, note: null }, DECLARED)).toEqual([])
    expect(callInputProblems({ email: null, seats: 1 }, DECLARED)).toEqual([
      { name: 'email', kind: 'missing', message: 'Required' },
    ])
  })

  it('says where a nested value breaks its rules', () => {
    const declared: TriggerInput[] = [
      { name: 'address', type: 'object', fields: [{ name: 'city', type: 'string' }] },
    ]
    expect(callInputProblems({ address: {} }, declared)).toEqual([
      { name: 'address', kind: 'invalid', message: 'city: Required' },
    ])
  })

  it('takes an expression as it is, whatever the input', () => {
    expect(
      callInputProblems({ email: '{{lookup.email}}', seats: '{{count.result}}' }, DECLARED),
    ).toEqual([])
  })

  it('takes text around an expression for a text input, not for a number', () => {
    expect(
      callInputProblems({ email: 'ops+{{lookup.id}}@b.co', seats: '{{count.result}}0' }, DECLARED),
    ).toEqual([
      {
        name: 'seats',
        kind: 'invalid',
        message: 'Use one {{ }} alone here: text around it sends text',
      },
    ])
  })
})

describe('callInputValues', () => {
  const call = (data: Record<string, unknown>, type = 'sub_workflow') => ({ type, data })

  it.each([
    [
      'its inputs when set',
      { inputs: { email: 'a@b.co' }, input: '{ x: 1 }' },
      { email: 'a@b.co' },
    ],
    ['nothing sent when neither inputs nor code is set', {}, {}],
    ['null when written as code', { input: '{ email: lookup.email }' }, null],
  ])('reads %s', (_, data, expected) => {
    expect(callInputValues(call(data))).toEqual(expected)
  })

  it('reads a function call’s inputs only while its request sends a body', () => {
    expect(callInputValues(call({ inputs: { a: 1 } }, 'sub_script'))).toEqual({ a: 1 })
    expect(callInputValues(call({ method: 'GET', inputs: { a: 1 } }, 'sub_script'))).toBeNull()
  })

  it('reads nothing of a call on the Cloudflare side, which sends its code', () => {
    const data = { target: 'cloudflare', inputs: { a: 1 } }
    expect(callInputValues(call(data))).toBeNull()
    expect(callInputsInUse(call(data))).toBeUndefined()
  })

  it('sends the inputs in place of the code once they are set, on AwaitStep', () => {
    expect(callInputsInUse(call({ inputs: { a: 1 }, input: '{ b: 2 }' }))).toEqual({ a: 1 })
    expect(callInputsInUse(call({ input: '{ b: 2 }' }))).toBeUndefined()
  })

  it('reads nothing of a node that calls nothing', () => {
    expect(callInputValues(call({ inputs: { a: 1 } }, 'step'))).toBeNull()
  })
})

describe('inputsACallFills', () => {
  it.each([
    ['a workflow, however it starts, its defaults kept', 'workflow', 'GET', DECLARED],
    ['a workflow with HTTP off', 'workflow', null, DECLARED],
    ['a function that reads a JSON body, its defaults kept', 'script', 'POST', DECLARED],
    ['a function that reads the query string', 'script', 'GET', []],
    ['a function with HTTP off', 'script', null, []],
  ] as const)('fills %s', (_, kind, method, expected) => {
    expect(inputsACallFills(kind, DECLARED, method)).toEqual(expected)
  })

  it('fills nothing for a target with no inputs declared', () => {
    expect(inputsACallFills('workflow', null, 'POST')).toEqual([])
  })
})

describe('callInputsDataProblems', () => {
  const call = (inputs: unknown, type = 'sub_workflow') => ({ type, data: { inputs } })

  it('refuses a key code could not write as an input name', () => {
    const inputs = JSON.parse('{"email":1,"2fa":1,"a-b":1,"constructor":1,"__proto__":1}')
    expect(callInputsDataProblems(call(inputs))).toEqual([
      expect.stringContaining('"2fa"'),
      expect.stringContaining('"a-b"'),
      expect.stringContaining('"constructor"'),
      expect.stringContaining('"__proto__"'),
    ])
  })

  it('refuses more inputs than any target takes', () => {
    const inputs = Object.fromEntries(
      Array.from({ length: MAX_CALL_INPUTS + 1 }, (_, i) => [`k${i}`, 1]),
    )
    expect(callInputsDataProblems(call(inputs))).toEqual([
      `sets ${MAX_CALL_INPUTS + 1} inputs; a call sets at most ${MAX_CALL_INPUTS}`,
    ])
  })

  it('refuses a literal nested too deep to write out', () => {
    let deep: unknown = 1
    for (let i = 0; i < 10_000; i++) deep = [deep]
    expect(callInputsDataProblems(call({ ok: [[1]], deep }))).toEqual([
      expect.stringContaining('"deep" nests more than'),
    ])
  })

  it('leaves a node that calls nothing alone, whatever its inputs', () => {
    expect(callInputsDataProblems(call({ '2fa': 1 }, 'custom:abc'))).toEqual([])
  })
})

describe('checking many calls to one target', () => {
  afterEach(() => vi.restoreAllMocks())

  it('compiles each pattern once, however many calls are judged against the same inputs', () => {
    const declared: TriggerInput[] = [
      { name: 'code', type: 'string', pattern: '^[A-Z]{3}$' },
      { name: 'meta', type: 'object', fields: [{ name: 'ref', type: 'string', pattern: '^r-' }] },
    ]
    const compile = vi.spyOn(RE2JS, 'compile')
    for (let i = 0; i < 50; i++) callInputProblems({ code: 'ABC', meta: { ref: 'r-1' } }, declared)
    expect(compile).toHaveBeenCalledTimes(2)
  })

  it('finds what a deploy refuses without checking any value', () => {
    const compile = vi.spyOn(RE2JS, 'compile')
    expect(missingCallInputs({ email: 'x', note: null }, DECLARED)).toEqual(['seats'])
    expect(compile).not.toHaveBeenCalled()
  })
})
