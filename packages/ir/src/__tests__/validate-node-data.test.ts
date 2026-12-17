import { describe, it, expect } from 'vitest'
import { validateNodeData } from '../validate.js'
import type { WorkflowNode } from '../types.js'

function makeNode(type: string, data: Record<string, unknown>): WorkflowNode {
  return {
    id: 'n1',
    type,
    name: 'Node',
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data,
  }
}

describe('validateNodeData', () => {
  it('accepts well-formed builtin data', () => {
    expect(validateNodeData(makeNode('step', { code: 'return 1;', inline: false }))).toEqual([])
    expect(validateNodeData(makeNode('sleep', { duration: '10 seconds' }))).toEqual([])
    expect(validateNodeData(makeNode('sleep', { duration: 5000 }))).toEqual([])
  })

  // A field other fields' visibility depends on was read one way by the
  // checks and another by codegen: a lowercase "post" sent no body, and a
  // "false" string skipped the timeout's expression check but still waited.
  it.each([
    [
      'http_request',
      { url: 'https://x', method: 'post', body: '{ a: 1 }' },
      'method',
      '"Node" has Method "post"; use one of GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS',
      'POST',
    ],
    [
      'sub_script',
      { scriptId: 's', url: 'https://x', method: 'patch', body: '{}' },
      'method',
      '"Node" has Method "patch"; use one of GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS',
      'PATCH',
    ],
    [
      'sub_workflow',
      { workflowId: 'w', waitForCompletion: 'false', timeout: '{{nope.x}}' },
      'waitForCompletion',
      '"Node" has Wait for it to finish "false"; use true or false',
      false,
    ],
  ])(
    'refuses a %s field others depend on holding a value not of its kind, on save as well',
    (type, data, field, message, fixed) => {
      expect(validateNodeData(makeNode(type, data))).toEqual([
        { path: `nodes.n1.data.${field}`, message, nodeId: 'n1' },
      ])
      expect(validateNodeData(makeNode(type, { ...data, [field]: fixed }))).toEqual([])
    },
  )

  it('accepts the export, response key and inline fields on every kind that carries them', () => {
    const required: Record<string, Record<string, unknown>> = {
      step: { code: 'return 1;' },
      http_request: { url: 'https://x', durable: true },
      sub_workflow: { workflowId: 'w' },
      sub_script: { scriptId: 's', url: 'https://x' },
    }
    for (const [type, base] of Object.entries(required)) {
      expect(
        validateNodeData(makeNode(type, { ...base, export: true, exportAs: 'Result' }), {
          strict: true,
        }),
      ).toEqual([])
    }
    expect(
      validateNodeData(
        makeNode('http_request', { url: 'https://x', export: false, exportAs: 'Call' }),
        { strict: true },
      ),
    ).toEqual([])
  })

  it('accepts empty data — all fields are optional for legacy rows', () => {
    expect(validateNodeData(makeNode('step', {}))).toEqual([])
    expect(validateNodeData(makeNode('http_request', {}))).toEqual([])
  })

  it('accepts unknown extra keys (stored legacy strays like loop.maxIterations)', () => {
    const errors = validateNodeData(
      makeNode('loop', { loopType: 'times', count: 2, maxIterations: 2 }),
      { strict: true },
    )
    expect(errors).toEqual([])
  })

  it('reports wrong primitive types only in strict mode, with node-scoped paths', () => {
    const node = makeNode('step', { code: 123 })
    // Non-strict (the save/deploy gate) must accept legacy shapes.
    expect(validateNodeData(node)).toEqual([])
    const errors = validateNodeData(node, { strict: true })
    expect(errors).toHaveLength(1)
    expect(errors[0].path).toBe('nodes.n1.data.code')
    expect(errors[0].nodeId).toBe('n1')
  })

  it('never blocks legacy variance non-strictly (string count, partial branch arm)', () => {
    expect(validateNodeData(makeNode('loop', { loopType: 'times', count: '5' }))).toEqual([])
    expect(validateNodeData(makeNode('branch', { branches: [{ label: 'a' }] }))).toEqual([])
  })

  it('keeps the loop variant rules', () => {
    expect(validateNodeData(makeNode('loop', { loopType: 'sideways' }))[0].message).toContain(
      'must have loopType',
    )
    expect(validateNodeData(makeNode('loop', { loopType: 'forEach' }))[0].message).toContain(
      'requires a collection',
    )
    expect(
      validateNodeData(makeNode('loop', { loopType: 'times', count: 0 }))[0].message,
    ).toContain('count >= 1')
  })

  it('requires a sub-workflow target, not a provider export name', () => {
    const errors = validateNodeData(makeNode('sub_workflow', {}))
    expect(errors.map((e) => e.path)).toEqual(['nodes.n1.data.workflowId'])
  })

  it.each([
    ['an expression', { timestamp: '{{trigger.at}}' }],
    ['empty text', { timestamp: '' }],
    ['no timestamp', {}],
    ['a date with no time zone', { timestamp: '2026-06-01T09:30:00' }],
  ])('refuses a Sleep Until with %s', (_, data) => {
    const errors = validateNodeData(makeNode('sleep_until', data))
    expect(errors.map((e) => e.path)).toEqual(['nodes.n1.data.timestamp'])
    expect(errors[0]!.message).toBe(
      'Sleep Until "Node" needs a fixed date and time with a time zone, like 2026-01-01T09:00:00Z',
    )
  })

  it('accepts a Sleep Until with the date the canvas writes', () => {
    expect(
      validateNodeData(makeNode('sleep_until', { timestamp: '2026-06-01T09:30:00.000Z' })),
    ).toEqual([])
  })

  const UNREADABLE =
    'can’t be read: write a number, a space and seconds, minutes, hours or days in lower case, like 30 seconds'

  it.each([
    [
      'an expression',
      '{{get_price.wait}} seconds',
      'is a fixed length of time: an expression can’t set it',
    ],
    ['a unit it does not know', '2 weeks', UNREADABLE],
    ['text with no number', 'soon', UNREADABLE],
    // The engine reads each of these as milliseconds, or as no number at all.
    ['a unit in capitals', '2 Hours', UNREADABLE],
    ['no space before the unit', '1day', UNREADABLE],
    ['a space before it', ' 5 minutes', UNREADABLE],
    ['a short unit', '30s', UNREADABLE],
    ['two spaces', '5  seconds', UNREADABLE],
    ['part of a millisecond', 1.5, 'is not a whole number of milliseconds'],
    ['nothing', undefined, 'is empty'],
    ['zero', '0 minutes', 'is 0 or negative'],
    ['more than a year', '366 days', 'is over 365 days'],
  ])('refuses a Sleep whose duration is %s', (_, duration, problem) => {
    const errors = validateNodeData(makeNode('sleep', { duration }))
    expect(errors.map((e) => [e.path, e.message])).toEqual([
      ['nodes.n1.data.duration', `Sleep "Node": Duration ${problem}`],
    ])
  })

  it.each(['30 seconds', '1 seconds', '5 minutes', '1 hour', '365 days', 60_000])(
    'accepts a Sleep of %s',
    (duration) => {
      expect(validateNodeData(makeNode('sleep', { duration }))).toEqual([])
    },
  )

  it('holds a Wait for Event’s timeout to the same rule, and lets one with none take the default', () => {
    const wait = (timeout?: unknown) =>
      validateNodeData(makeNode('wait_for_event', { eventType: 'approved', timeout }))
    expect(wait('{{x}} hours').map((e) => [e.path, e.message])).toEqual([
      [
        'nodes.n1.data.timeout',
        'Wait for Event "Node": Timeout is a fixed length of time: an expression can’t set it',
      ],
    ])
    expect(wait('1 hour')).toEqual([])
    expect(wait()).toEqual([])
    // Blank is no default: the generated code would hand Cloudflare an empty timeout.
    expect(wait('  ').map((e) => e.message)).toEqual(['Wait for Event "Node": Timeout is empty'])
  })

  it('holds how long a Call Workflow waits to the same rule, while it waits', () => {
    const call = (data: Record<string, unknown>) =>
      validateNodeData(makeNode('sub_workflow', { workflowId: 'w', ...data }))
    expect(call({ timeout: '5 min' }).map((e) => [e.path, e.message])).toEqual([
      [
        'nodes.n1.data.timeout',
        'Call Workflow "Node": Give up after can’t be read: write a number, a space and seconds, minutes, hours or days in lower case, like 30 seconds',
      ],
    ])
    expect(call({ timeout: '400 days' }).map((e) => e.message)).toEqual([
      'Call Workflow "Node": Give up after is over 365 days',
    ])
    expect(call({ timeout: '10 minutes' })).toEqual([])
    expect(call({ timeout: '' })).toEqual([])
    // Not waiting hides the field, and its value is never written into the code.
    expect(call({ waitForCompletion: false, timeout: '5 min' })).toEqual([])
  })

  it('skips custom (non-builtin) node types entirely', () => {
    expect(validateNodeData(makeNode('google-gemini', { anything: 1 }))).toEqual([])
  })
})

describe('validateNodeData: a loop item name is a plain identifier', () => {
  it('accepts an identifier and refuses a pattern, a keyword and a name generated code already uses', () => {
    const loop = (itemVar: unknown) =>
      validateNodeData(makeNode('loop', { loopType: 'forEach', collection: 'rows', itemVar }))
    expect(loop('row')).toEqual([])
    expect(loop(undefined)).toEqual([])
    const taken = ['inputs', 'index', 'flow', 'stepArgs', 'waitForEventOrTimeout', '_loop_i', 'err']
    const hidesGenerated = ['_results', '_round', 'Promise', '$Process_item']
    for (const bad of [
      '(?:a+)+!',
      '[key, value]',
      'class',
      ...taken,
      ...hidesGenerated,
      'a b',
      42,
    ]) {
      const errors = loop(bad)
      expect(errors, String(bad)).toHaveLength(1)
      expect(errors[0]!.path).toBe('nodes.n1.data.itemVar')
      expect(errors[0]!.nodeId).toBe('n1')
    }
  })
})
