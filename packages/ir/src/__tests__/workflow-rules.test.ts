import { describe, it, expect } from 'vitest'
import { validateIR, validateScript } from '../validate.js'
import { nodeDefinitionSchema } from '../node-bundle.js'
import definition from './fixtures/http-request-definition.json'
import type { WorkflowNode } from '../types.js'

const meta = {
  name: 'rules',
  version: 1,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}

function node(id: string, overrides: Partial<WorkflowNode> = {}): WorkflowNode {
  return {
    id,
    type: 'step',
    name: id,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    data: { code: 'return 1;' },
    ...overrides,
  }
}

/** A graph with `subject` first and a step after it, wired so it is otherwise valid. */
function graphOf(subject: WorkflowNode) {
  const after = node('after')
  const edges =
    subject.type === 'loop'
      ? [{ id: 'e1', source: subject.id, target: 'after', label: 'body' }]
      : subject.type === 'branch'
        ? [{ id: 'e1', source: subject.id, target: 'after', label: 'yes' }]
        : [{ id: 'e1', source: subject.id, target: 'after' }]
  return { metadata: meta, nodes: [subject, after], edges, entryNodeId: subject.id }
}

function errorsOf(subject: WorkflowNode) {
  const result = validateIR(graphOf(subject))
  return result.ok ? [] : result.errors
}

const BANNED = ['Date.now()', 'new Date()', 'new Date', 'Math.random()', 'crypto.randomUUID()']

const branch = (condition: string) =>
  node('pick', { type: 'branch', data: { branches: [{ label: 'yes', condition }] } })
const whileLoop = (condition: string) =>
  node('each', { type: 'loop', data: { loopType: 'while', condition } })
const forEach = (collection: string) =>
  node('each', { type: 'loop', data: { loopType: 'forEach', collection } })
const breakOn = (condition: string) => node('stop', { type: 'break', data: { condition } })

describe('conditions that change when a run is replayed', () => {
  const FIELDS: [string, (expr: string) => WorkflowNode, string][] = [
    ['a branch condition', branch, 'nodes.pick.data.branches.0.condition'],
    ['a while loop condition', whileLoop, 'nodes.each.data.condition'],
    ['a loop collection', forEach, 'nodes.each.data.collection'],
    ['a break condition', breakOn, 'nodes.stop.data.condition'],
  ]
  const cases = FIELDS.flatMap(([field, make, path]) =>
    BANNED.map((call) => [field, call, make, path] as const),
  )

  it.each(cases)('refuses %s that uses %s, naming the node', (_field, call, make, path) => {
    const subject = make(`${call} > 5`)
    const errors = errorsOf(subject)
    const error = errors.find((e) => e.path === path)
    expect(error?.nodeId).toBe(subject.id)
    expect(error?.message).toContain(subject.name)
    expect(error?.message).toContain('Compute it in a step first')
  })

  it.each([
    ['a date read from the inputs', 'new Date(inputs.date) > new Date(inputs.cutoff)'],
    ['the call written in a string', '"Date.now()" === inputs.text'],
    ['the call in a comment', 'inputs.ready /* not Date.now() */'],
    ['a name that only starts like Date', 'new DateTimeFormat().ok'],
  ])('allows %s', (_what, condition) => {
    expect(errorsOf(branch(condition))).toEqual([])
  })

  // The generated loop uses only the field its type needs: one left from another type is never run.
  it.each([
    ['a forEach loop with a condition left from while', { loopType: 'forEach', collection: 'inputs.rows', condition: 'Date.now() > 5' }], // prettier-ignore
    ['a while loop with a collection left from forEach', { loopType: 'while', condition: 'inputs.more', collection: 'Math.random()' }], // prettier-ignore
    ['a times loop with both left over', { loopType: 'times', count: 2, condition: 'Date.now()', collection: 'Math.random()' }], // prettier-ignore
  ])('allows %s', (_what, data) => {
    expect(errorsOf(node('each', { type: 'loop', data }))).toEqual([])
  })
})

describe('step timeouts', () => {
  const stepWith = (timeout: unknown) => node('work', { data: { code: 'return 1;', timeout } })
  const withConfig = (type: string, timeout: string | number, data: Record<string, unknown> = {}) =>
    node('work', { type, data, config: { timeout } })

  it.each([
    ['a step', stepWith('31 minutes')],
    ['a step, in milliseconds', withConfig('step', 31 * 60_000, { code: 'return 1;' })],
    ['a step with its own config', withConfig('step', '2 hours', { code: 'return 1;' })],
    [
      'a durable HTTP request',
      node('work', {
        type: 'http_request',
        data: { url: 'https://example.com', method: 'GET', durable: true, timeout: '1 hour' },
      }),
    ],
    [
      'an HTTP request that says nothing of durable, so is one',
      node('work', {
        type: 'http_request',
        data: { url: 'https://example.com', method: 'GET', timeout: '1 hour' },
      }),
    ],
    ['a Call Function', node('work', { type: 'sub_script', data: { scriptId: 'f', timeout: '1 day' } })], // prettier-ignore
    ['a custom node', withConfig('acme_send', '45 minutes')],
  ])('refuses a timeout over 30 minutes on %s', (_what, subject) => {
    const error = errorsOf(subject).find((e) => e.message.includes('timeout'))
    expect(error?.nodeId).toBe('work')
    expect(error?.message).toContain('over 30 minutes')
    expect(error?.message).toContain('Wait for Event')
  })

  const settings = {
    'data.timeout': (value: string) =>
      node('work', { data: { code: 'return 1;', timeout: value } }),
    'data.retryDelay': (value: string) => node('work', { data: { code: 'return 1;', retryDelay: value } }), // prettier-ignore
    'config.timeout': (value: string) => node('work', { config: { timeout: value } }),
    'config.retries.delay': (value: string) => node('work', { config: { retries: { limit: 2, delay: value } } }), // prettier-ignore
  }
  const cases = Object.entries(settings).flatMap(([path, make]) =>
    ['5 min', '10 Minutes', '30s', 'banana'].map((value) => [path, value, make] as const),
  )

  it.each(cases)(
    'refuses %s written as %j, naming the step and the setting',
    (path, value, make) => {
      const what = path.endsWith('imeout') ? 'step timeout' : 'retry delay'
      expect(errorsOf(make(value)).map((e) => [e.path, e.nodeId, e.message])).toEqual([
        [
          `nodes.work.${path}`,
          'work',
          `work: the ${what} can’t be read: write a number, a space and seconds, minutes, hours or days in lower case, like 30 seconds.`,
        ],
      ])
    },
  )

  it.each(Object.entries(settings))('saves %s written as the canvas writes it', (_path, make) => {
    expect(errorsOf(make('30 seconds'))).toEqual([])
    expect(errorsOf(make('1 minute'))).toEqual([])
  })

  it.each([
    ['a durable HTTP request', node('work', { type: 'http_request', data: { url: 'https://example.com', method: 'GET', durable: true, retryDelay: '5 min' } })], // prettier-ignore
    ['a Call Function', node('work', { type: 'sub_script', data: { scriptId: 'f', timeout: '30s' } })], // prettier-ignore
  ])('holds the step settings of %s to the same form', (_what, subject) => {
    expect(errorsOf(subject).map((e) => e.message)).toEqual([
      expect.stringContaining('can’t be read: write a number, a space'),
    ])
  })

  it.each([
    // The node's own config replaces its loose settings whole: those are never written into the code.
    ['loose settings beside a config', node('work', { data: { code: 'return 1;', retryDelay: '5 min' }, config: { timeout: '30 seconds' } })], // prettier-ignore
    ['an inline step', node('work', { data: { code: 'x = 1', inline: true, timeout: '5 min', retryDelay: '30s' } })], // prettier-ignore
    ['an HTTP request that is not durable', node('work', { type: 'http_request', data: { url: 'https://example.com', method: 'GET', durable: false, retryDelay: '5 min' } })], // prettier-ignore
  ])('leaves alone the settings no step carries: %s', (_what, subject) => {
    expect(errorsOf(subject).filter((e) => e.message.includes('read'))).toEqual([])
  })

  it.each(['timeout', 'retryDelay'])(
    'refuses a step %s in its data given as a number, which the code would drop',
    (field) => {
      const subject = node('work', { data: { code: 'return 1;', [field]: 31 * 60_000 } })
      expect(errorsOf(subject).map((e) => [e.path, e.message])).toEqual([
        [
          `nodes.work.data.${field}`,
          `work: the ${field === 'timeout' ? 'step timeout' : 'retry delay'} is a number here: write it as text, like 30 seconds.`,
        ],
      ])
    },
  )

  it('refuses a step timeout over 30 minutes with the same message as before', () => {
    expect(errorsOf(stepWith('31 minutes')).map((e) => e.message)).toEqual([
      'work: the step timeout is over 30 minutes. To wait longer, use Wait for Event, or check in a loop with a Sleep.',
    ])
  })

  it.each([
    ['a step at exactly 30 minutes', stepWith('30 minutes')],
    ['a step at 10 seconds', stepWith('10 seconds')],
    [
      'an HTTP request that is not durable',
      node('work', {
        type: 'http_request',
        data: { url: 'https://example.com', method: 'GET', durable: false, timeout: '2 hours' },
      }),
    ],
    ['a sleep', node('work', { type: 'sleep', data: { duration: '30 days' } })],
    ['an inline step with a config left from before', withConfig('step', '2 hours', { code: 'x = 1', inline: true })], // prettier-ignore
    ['an HTTP request that is not durable, with a config', withConfig('http_request', '2 hours', { url: 'https://example.com', method: 'GET', durable: false })], // prettier-ignore
    ['an inline custom node', withConfig('acme_send', '2 hours', { inline: true })],
    ['a branch with a config', withConfig('branch', '2 hours', { branches: [{ label: 'yes', condition: 'true' }] })], // prettier-ignore
    ['a wait for an event', node('work', { type: 'wait_for_event', data: { eventType: 'go', timeout: '30 days' } })], // prettier-ignore
    ['a Call Workflow wait', node('work', { type: 'sub_workflow', data: { workflowId: 'w', waitForCompletion: true, timeout: '3 days' } })], // prettier-ignore
  ])('allows %s', (_what, subject) => {
    expect(errorsOf(subject).filter((e) => e.message.includes('timeout'))).toEqual([])
  })

  it('refuses a custom node definition whose default timeout is over 30 minutes', () => {
    const over = { ...definition, id: 'acme', runtime: { defaultTimeout: '1 hour' } }
    const within = { ...definition, id: 'acme', runtime: { defaultTimeout: '30 seconds' } }
    expect(nodeDefinitionSchema.safeParse(over).success).toBe(false)
    expect(nodeDefinitionSchema.safeParse(within).success).toBe(true)
  })
})

describe('a Function', () => {
  // A Function runs once per request: nothing is replayed, and its steps are no Cloudflare step.
  const functionOf = (subject: WorkflowNode) =>
    validateScript({ ...graphOf(subject), kind: 'script', metadata: { ...meta, name: 'fn' } })

  it.each([
    ['a condition that reads the clock', branch('Date.now() > 5')],
    [
      'a step timeout over 30 minutes',
      node('work', { data: { code: 'return 1;', timeout: '2 hours' } }),
    ],
    // Its runtime reads durations itself, and reads this one right.
    ['a step timeout written short', node('work', { data: { code: 'return 1;', timeout: '5 min', retryDelay: '2s' } })], // prettier-ignore
  ])('allows %s', (_what, subject) => {
    const result = functionOf(subject)
    expect(result.ok ? [] : result.errors).toEqual([])
  })

  it('still refuses a stored Race node', () => {
    const result = functionOf(node('first', { type: 'race', data: {} }))
    expect(result.ok ? [] : result.errors.map((e) => e.message)).toEqual([
      expect.stringContaining('Race was removed'),
    ])
  })
})

describe('Race nodes', () => {
  it('refuses a stored Race node with a pointer to Promise.race in a step', () => {
    const errors = errorsOf(node('first', { type: 'race', data: {} }))
    const error = errors.find((e) => e.nodeId === 'first')
    expect(error?.message).toContain('Race was removed')
    expect(error?.message).toContain('Promise.race')
  })
})
