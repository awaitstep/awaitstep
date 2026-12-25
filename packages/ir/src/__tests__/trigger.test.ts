import { describe, expect, it, vi } from 'vitest'
import { RE2JS } from 're2js'
import {
  inputsTypeSource,
  NO_WAY_TO_START_MESSAGE,
  triggerDependencyProblem,
  triggerProblems,
  validateArtifact,
  validateInputs,
  workflowTriggerSchema,
  type TriggerInput,
  type WorkflowTrigger,
} from '../index.js'

const signup: TriggerInput[] = [
  { name: 'email', type: 'string', format: 'email' },
  { name: 'count', type: 'integer', min: 1, required: false, default: 1 },
  { name: 'plan', type: 'string', enum: ['free', 'pro'], required: false },
]

describe('validateInputs', () => {
  it.each([
    ['fills a default', { email: 'a@b.co' }, { email: 'a@b.co', count: 1 }],
    [
      'keeps a sent value',
      { email: 'a@b.co', count: 3, plan: 'pro' },
      { email: 'a@b.co', count: 3, plan: 'pro' },
    ],
    ['drops values not declared', { email: 'a@b.co', extra: true }, { email: 'a@b.co', count: 1 }],
    [
      'takes null for an optional value as not sent',
      { email: 'a@b.co', plan: null },
      { email: 'a@b.co', count: 1 },
    ],
  ])('%s', (_name, body, params) => {
    expect(validateInputs(signup, body)).toEqual({ ok: true, params })
  })

  it.each([
    ['a missing required value', {}, [{ path: 'email', message: 'Required' }]],
    ['a bad email and a count under its minimum', { email: 'nope', count: 0 }, ['email', 'count']],
    ['a value outside the allowed list', { email: 'a@b.co', plan: 'gold' }, ['plan']],
    ['a fraction for an integer', { email: 'a@b.co', count: 1.5 }, ['count']],
  ])('refuses %s', (_name, body, expected) => {
    const result = validateInputs(signup, body)
    expect(result.ok).toBe(false)
    if (result.ok) return
    if (typeof expected[0] === 'string') {
      expect(result.fields.map((field) => field.path)).toEqual(expected)
    } else {
      expect(result.fields).toEqual(expected)
    }
  })

  it('refuses a body that is not an object, naming no field', () => {
    const result = validateInputs(signup, [1, 2])
    expect(result).toEqual({ ok: false, fields: [{ path: '', message: 'Expected a JSON object' }] })
  })

  it('passes any payload through when no inputs are declared', () => {
    expect(validateInputs([], [1, 2])).toEqual({ ok: true, params: [1, 2] })
  })

  it.each([
    ['a number', { name: 'limit', type: 'number' }, '5', 5],
    ['an integer', { name: 'limit', type: 'integer' }, '5', 5],
    ['true', { name: 'on', type: 'boolean' }, 'true', true],
    ['0 as false', { name: 'on', type: 'boolean' }, '0', false],
    ['the last of a repeated value', { name: 'limit', type: 'integer' }, ['1', '2'], 2],
  ] as [string, TriggerInput, unknown, unknown][])(
    'reads %s from a query string',
    (_name, input, raw, value) => {
      expect(validateInputs([input], { [input.name]: raw }, 'query')).toEqual({
        ok: true,
        params: { [input.name]: value },
      })
    },
  )

  it.each([
    ['text for a number', { name: 'limit', type: 'integer' }, 'x'],
    ['an empty required number', { name: 'limit', type: 'integer' }, ''],
    ['a word for a boolean', { name: 'on', type: 'boolean' }, 'yes'],
  ] as [string, TriggerInput, unknown][])('refuses %s in a query string', (_name, input, raw) => {
    expect(validateInputs([input], { [input.name]: raw }, 'query').ok).toBe(false)
  })

  it('takes an empty optional number in a query string as not sent', () => {
    const inputs: TriggerInput[] = [{ name: 'limit', type: 'integer', required: false }]
    expect(validateInputs(inputs, { limit: '' }, 'query')).toEqual({ ok: true, params: {} })
    expect(validateInputs(inputs, {}, 'query')).toEqual({ ok: true, params: {} })
    const defaulted: TriggerInput[] = [
      { name: 'limit', type: 'integer', required: false, default: 10 },
    ]
    expect(validateInputs(defaulted, { limit: '' }, 'query')).toEqual({
      ok: true,
      params: { limit: 10 },
    })
  })

  it('gives an optional input sent as null its default, a fresh copy each time', () => {
    const inputs: TriggerInput[] = [
      { name: 'seats', type: 'integer', required: false, default: 1 },
      { name: 'cfg', type: 'object', required: false, default: { a: { b: 1 } } },
    ]
    const first = validateInputs(inputs, { seats: null })
    expect(first).toEqual({ ok: true, params: { seats: 1, cfg: { a: { b: 1 } } } })
    ;(first as { params: { cfg: { a: { b: number } } } }).params.cfg.a.b = 99
    expect(validateInputs(inputs, {})).toEqual({
      ok: true,
      params: { seats: 1, cfg: { a: { b: 1 } } },
    })
  })

  describe('text checked against a pattern', () => {
    const code: TriggerInput[] = [
      { name: 'codes', type: 'array', items: { type: 'string', pattern: '^[a-z]+$' } },
    ]
    const read = (texts: string[]) => {
      const compiled = validateInputs(code, { codes: ['warm'] })
      expect(compiled.ok).toBe(true)
      const test = vi.spyOn(RE2JS.prototype, 'matcher')
      const result = validateInputs(code, { codes: texts })
      const matched = test.mock.calls.length
      test.mockRestore()
      return { result, matched }
    }

    it('refuses a value past the limit without reading it', () => {
      const { result, matched } = read(['a'.repeat(1001)])
      expect(result).toEqual({
        ok: false,
        fields: [{ path: 'codes.0', message: expect.stringContaining('up to 1000 characters') }],
      })
      expect(matched).toBe(0)
    })

    it('stops matching once one check has read its allowance, and says so', () => {
      const { result, matched } = read(Array.from({ length: 12 }, () => 'a'.repeat(1000)))
      expect(matched).toBe(10)
      expect(result).toEqual({
        ok: false,
        fields: [
          { path: 'codes.10', message: 'Too much text to check against patterns at once' },
          { path: 'codes.11', message: 'Too much text to check against patterns at once' },
        ],
      })
      // The next check starts with its whole allowance again.
      expect(read(['abc']).result).toEqual({ ok: true, params: { codes: ['abc'] } })
    })

    it('never matches a value its length rule already refused', () => {
      const short: TriggerInput[] = [{ name: 'id', type: 'string', maxLength: 3, pattern: '^a' }]
      expect(validateInputs(short, { id: 'bbbbb' })).toEqual({
        ok: false,
        fields: [{ path: 'id', message: expect.stringContaining('<=3') }],
      })
    })
  })

  it('checks nested objects and list items, with dotted paths', () => {
    const inputs: TriggerInput[] = [
      {
        name: 'order',
        type: 'object',
        fields: [
          { name: 'id', type: 'string', format: 'uuid' },
          { name: 'items', type: 'array', items: { type: 'integer', min: 1 } },
        ],
      },
    ]
    const result = validateInputs(inputs, { order: { id: 'x', items: [1, 0] } })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.fields.map((f) => f.path)).toEqual(['order.id', 'order.items.1'])
  })
})

describe('triggerProblems', () => {
  it.each<[string, WorkflowTrigger, boolean]>([
    ['HTTP off and no schedules', { inputs: [] }, true],
    ['HTTP off and an empty schedule list', { inputs: [], schedules: [] }, true],
    ['HTTP on', { inputs: [], http: { method: 'POST' } }, false],
    ['a schedule only', { inputs: [], schedules: ['0 9 * * *'] }, false],
  ])('with %s, says whether it starts nothing', (_name, trigger, refused) => {
    const problem = triggerProblems(trigger).find((found) => found.path === 'trigger')
    expect(problem?.message).toBe(refused ? NO_WAY_TO_START_MESSAGE : undefined)
  })

  it.each<[string, WorkflowTrigger, string]>([
    [
      'a name that is not an identifier',
      { inputs: [{ name: 'my-email', type: 'string' }] },
      'trigger.inputs.0.name',
    ],
    [
      'a name declared twice',
      {
        inputs: [
          { name: 'a', type: 'string' },
          { name: 'a', type: 'number' },
        ],
      },
      'trigger.inputs.1.name',
    ],
    [
      'a text rule on a number',
      { inputs: [{ name: 'a', type: 'number', minLength: 2 }] },
      'trigger.inputs.0',
    ],
    [
      'a pattern that does not parse',
      { inputs: [{ name: 'a', type: 'string', pattern: '(' }] },
      'trigger.inputs.0',
    ],
    [
      'a minimum over the maximum',
      { inputs: [{ name: 'a', type: 'number', min: 5, max: 1 }] },
      'trigger.inputs.0',
    ],
    [
      'a default that breaks its own rules',
      { inputs: [{ name: 'a', type: 'integer', min: 1, required: false, default: 0 }] },
      'trigger.inputs.0.default',
    ],
    [
      'a default on a required input',
      { inputs: [{ name: 'a', type: 'integer', default: 1 }] },
      'trigger.inputs.0.default',
    ],
    [
      'a default on a required nested field',
      {
        inputs: [
          {
            name: 'o',
            type: 'object',
            fields: [{ name: 'a', type: 'string', required: true, default: 'x' }],
          },
        ],
      },
      'trigger.inputs.0.fields.0.default',
    ],
    [
      'an object input on a GET',
      { inputs: [{ name: 'a', type: 'object' }], http: { method: 'GET' } },
      'trigger.inputs.0.type',
    ],
    ['a cron that does not parse', { inputs: [], schedules: ['nope'] }, 'trigger.schedules.0'],
    [
      'an input named instanceId',
      { inputs: [{ name: 'instanceId', type: 'string' }] },
      'trigger.inputs.0.name',
    ],
    [
      'allowed values beside other text rules',
      { inputs: [{ name: 'a', type: 'string', enum: ['x'], minLength: 2 }] },
      'trigger.inputs.0',
    ],
    [
      'a schedule listed twice',
      { inputs: [], schedules: ['0 9 * * *', '0 9 * * *'] },
      'trigger.schedules.1',
    ],
    [
      'schedule params that break the inputs',
      {
        inputs: [{ name: 'email', type: 'string' }],
        schedules: [{ cron: '0 9 * * *', params: {} }],
      },
      'trigger.schedules.0.params.email',
    ],
    [
      'params on a schedule whose handler supplies them',
      {
        inputs: [{ name: 'email', type: 'string' }],
        schedules: [{ cron: '0 9 * * *', params: { email: 'a@b.co' }, paramsFrom: 'handler' }],
      },
      'trigger.schedules.0.params',
    ],
  ])('refuses %s', (_name, trigger, path) => {
    expect(triggerProblems(trigger).map((error) => error.path)).toContain(path)
  })

  it.each([
    ['a lookahead', '(?=a)b'],
    ['a backreference', '(a)\\1'],
  ])('refuses a pattern with %s, which it cannot check', (_name, pattern) => {
    const problems = triggerProblems({
      inputs: [{ name: 'a', type: 'string', pattern }],
      http: { method: 'POST' },
    })
    expect(problems.map((problem) => problem.message)).toEqual([
      expect.stringContaining('not a pattern this can check'),
    ])
  })

  it.each(['toString', 'constructor', '__proto__', 'hasOwnProperty'])(
    'refuses an input named %s, which every object already has',
    (name) => {
      const problems = triggerProblems({
        inputs: [{ name, type: 'string' }],
        http: { method: 'POST' },
      })
      expect(problems.map((problem) => problem.path)).toEqual(['trigger.inputs.0.name'])
    },
  )

  it('asks no inputs of a schedule whose handler supplies them, and still asks them of the others', () => {
    const trigger: WorkflowTrigger = {
      inputs: [{ name: 'email', type: 'string' }],
      schedules: [{ cron: '0 9 * * *', paramsFrom: 'handler' }, '0 10 * * *'],
    }
    expect(triggerProblems(trigger).map((error) => error.message)).toEqual([
      'Schedule 2: its runs need "email"',
    ])
    expect(workflowTriggerSchema.parse(trigger)).toEqual(trigger)
  })

  it('says which input a schedule leaves out of its params', () => {
    const problems = triggerProblems({
      inputs: [{ name: 'email', type: 'string', format: 'email' }],
      schedules: [
        { cron: '0 9 * * *', params: {} },
        { cron: '0 10 * * *', params: { email: 'x' } },
      ],
    })
    expect(problems.map((problem) => problem.message)).toEqual([
      'Schedule 1: its runs need "email"',
      'Schedule 2: "email": invalid email address',
    ])
  })

  it('accepts a sound trigger', () => {
    expect(
      triggerProblems({
        inputs: signup,
        http: { method: 'POST' },
        schedules: [
          { cron: '0 9 * * MON-FRI', timezone: 'Europe/Amsterdam', params: { email: 'a@b.co' } },
        ],
      }),
    ).toEqual([])
  })

  it('refuses a broken trigger when a document is saved', () => {
    const result = validateArtifact({
      metadata: { name: 'w', version: 1, createdAt: '', updatedAt: '' },
      nodes: [
        {
          id: 'a',
          type: 'step',
          name: 'A',
          position: { x: 0, y: 0 },
          version: '1.0.0',
          provider: 'cloudflare',
          data: { code: '' },
        },
      ],
      edges: [],
      entryNodeId: 'a',
      trigger: { inputs: [{ name: '1st', type: 'string' }] },
    })
    expect(result.ok).toBe(false)
  })
})

describe('patterns', () => {
  it('checks a pattern that backtracks forever in RegExp in linear time', () => {
    const inputs: TriggerInput[] = [{ name: 'a', type: 'string', pattern: '^(a|a)*$' }]
    const started = performance.now()
    const result = validateInputs(inputs, { a: `${'a'.repeat(5000)}!` })
    expect(performance.now() - started).toBeLessThan(1000)
    expect(result.ok).toBe(false)
    expect(validateInputs(inputs, { a: 'aaa' }).ok).toBe(true)
  })

  it('finds a pattern anywhere in the value unless anchored, as RegExp does', () => {
    expect(validateInputs([{ name: 'a', type: 'string', pattern: 'b' }], { a: 'abc' }).ok).toBe(
      true,
    )
    expect(validateInputs([{ name: 'a', type: 'string', pattern: '^b' }], { a: 'abc' }).ok).toBe(
      false,
    )
  })

  it('refuses a url that is not a web address', () => {
    const inputs: TriggerInput[] = [{ name: 'u', type: 'string', format: 'url' }]
    expect(validateInputs(inputs, { u: 'javascript:alert(1)' }).ok).toBe(false)
    expect(validateInputs(inputs, { u: 'https://a.example/x' }).ok).toBe(true)
  })
})

describe('validateArtifact with deep inputs', () => {
  it('refuses inputs nested past the limit without overflowing', () => {
    let shape: Record<string, unknown> = { type: 'string' }
    for (let i = 0; i < 20_000; i++) shape = { type: 'array', items: shape }
    const result = validateArtifact({
      metadata: { name: 'w', version: 1, createdAt: '', updatedAt: '' },
      nodes: [],
      edges: [],
      entryNodeId: 'a',
      trigger: { inputs: [{ name: 'deep', ...shape }] },
    })
    expect(result).toEqual({
      ok: false,
      errors: [{ path: 'trigger.inputs', message: expect.stringContaining('nest more than 8') }],
    })
  })

  // `a` holds 100 characters; the nested fields make up the rest of the total.
  const patterned = (rest: number): WorkflowTrigger => ({
    inputs: [
      { name: 'a', type: 'string', pattern: 'x'.repeat(100) },
      {
        name: 'b',
        type: 'object',
        fields: [
          { name: 'c', type: 'string', pattern: 'y'.repeat(rest - 400) },
          { name: 'd', type: 'string', pattern: 'z'.repeat(400) },
        ],
      },
    ],
    http: { method: 'POST' },
  })
  const document = (trigger: WorkflowTrigger) => ({
    metadata: { name: 'w', version: 1, createdAt: '', updatedAt: '' },
    nodes: [],
    edges: [],
    entryNodeId: 'a',
    trigger,
  })
  const tooLong = expect.stringContaining('more than 1000 characters')

  it('takes patterns up to 1000 characters in all', () => {
    expect(triggerProblems(patterned(900))).toEqual([])
  })

  it('refuses patterns past 1000 characters in all before compiling any, on save and in the editor', () => {
    const compile = vi.spyOn(RE2JS, 'compile')
    expect(validateArtifact(document(patterned(901)))).toEqual({
      ok: false,
      errors: [{ path: 'trigger.inputs', message: tooLong }],
    })
    expect(triggerProblems(patterned(901))).toEqual([{ path: 'trigger.inputs', message: tooLong }])
    expect(compile).not.toHaveBeenCalled()
    compile.mockRestore()
  })
})

describe('inputsTypeSource', () => {
  it('writes the inputs as a plain type, optional only without a default', () => {
    expect(inputsTypeSource(signup)).toBe(
      '{\n  email: string;\n  count: number;\n  plan?: "free" | "pro";\n}',
    )
  })

  it('takes any body when no inputs are declared', () => {
    expect(inputsTypeSource([])).toBe('Record<string, any>')
  })

  it('types lists and nested objects', () => {
    expect(
      inputsTypeSource([
        { name: 'tags', type: 'array', items: { type: 'string' } },
        { name: 'meta', type: 'object', fields: [{ name: 'ok', type: 'boolean' }] },
      ]),
    ).toBe('{\n  tags: string[];\n  meta: {\n    ok: boolean;\n  };\n}')
  })
})

describe('triggerDependencyProblem', () => {
  it.each([
    [undefined, false],
    [{ hono: '^4.0.0' }, false],
    [{ zod: '^4.1.0' }, false],
    [{ zod: '4.6.7' }, false],
    [{ zod: '~4.2' }, false],
    [{ zod: '^3.23.0' }, true],
    [{ zod: 'latest' }, true],
    [{ re2js: '^2.0.0' }, false],
    [{ re2js: '^1.2.0' }, true],
  ])('with %j, refuses: %s', (dependencies, refused) => {
    expect(triggerDependencyProblem(dependencies) !== null).toBe(refused)
  })
})
