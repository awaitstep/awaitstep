import { AsyncLocalStorage } from 'node:async_hooks'
import { describe, it, expect } from 'vitest'
import type { WorkflowEdge, WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import {
  buildOutputConsumption,
  computeVarNames,
  createGenerationContext,
} from '@awaitstep/codegen'
import { generateNodeCode } from '../../codegen/generate.js'

// Cloudflare's rules of Workflows for the code a loop or a parallel turns
// into: no step, sleep or wait inside another step, a name per step that no
// other step in the run shares, and a loop's value with one entry per round.
// Each graph is generated and then run against a host that records every
// primitive it is asked for.

function node(id: string, type: string, data: Record<string, unknown> = {}): WorkflowNode {
  return { id, type, name: id, position: { x: 0, y: 0 }, version: '1.0.0', data }
}
const step = (id: string, code = `return "${id}";`) => node(id, 'step', { code })
const inline = (id: string) => node(id, 'step', { code: `const ${id}_seen = 1;`, inline: true })
const sleep = (id: string) => node(id, 'sleep', { duration: '1 second' })
const edge = (source: string, target: string, label?: string): WorkflowEdge => ({
  id: `${source}-${target}`,
  source,
  target,
  ...(label !== undefined && { label }),
})
function graph(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowIR {
  return {
    metadata: { name: 'rules', version: 1, createdAt: '', updatedAt: '' },
    nodes,
    edges,
    entryNodeId: nodes[0]!.id,
  }
}

interface Ran {
  /** Every step, sleep and wait the code asked for, by name, in order. */
  names: string[]
  /** Those asked for while another step's callback was running. */
  nested: string[]
  blocks: string[]
  /** The inline nodes run in `flow.inline`, and those of them that failed. */
  inline: string[]
  failed: string[]
  value: unknown
}

/** Generates the graph's first node and runs it against a recording host. */
async function run(
  ir: WorkflowIR,
  payload: Record<string, unknown> = {},
  mode: 'workflow' | 'script' = 'workflow',
): Promise<Ran & { code: string }> {
  const top = ir.nodes[0]!
  // As the emitter judges it: a value is kept only when something reads it. The run's own
  // value (the first node's) is read by this harness.
  const varNames = computeVarNames(ir.nodes)
  const reads = buildOutputConsumption(ir, (id) => varNames.get(id) ?? id)
  const ctx = createGenerationContext(ir.nodes, {
    readsOutput: (id) => id === top.id || reads.isConsumed(id),
  })
  const code = generateNodeCode(top, ir, ctx, undefined, undefined, mode)
  const inStep = new AsyncLocalStorage<string>()
  const ran: Ran = { names: [], nested: [], blocks: [], inline: [], failed: [], value: undefined }
  const asked = (name: string) => {
    ran.names.push(name)
    const outer = inStep.getStore()
    if (outer) ran.nested.push(`${name} inside ${outer}`)
  }
  const flow = {
    async step(name: string, a: unknown, b?: unknown) {
      asked(name)
      const fn = (typeof a === 'function' ? a : b) as (c: { attempt: number }) => unknown
      return inStep.run(name, () => fn({ attempt: 1 }))
    },
    async sleep(name: string) {
      asked(name)
    },
    async waitForEvent(name: string) {
      asked(name)
      return { payload: name }
    },
    async block(name: string, fn: () => Promise<unknown>) {
      ran.blocks.push(name)
      return fn()
    },
    mark() {},
    async inline(name: string, fn: () => Promise<unknown>) {
      ran.inline.push(name)
      try {
        return await fn()
      } catch (error) {
        ran.failed.push(name)
        throw error
      }
    },
  }
  // A wait whose id starts with `late` times out, as the runtime's helper reports it: a symbol.
  const waitForEventOrTimeout = async (f: typeof flow, name: string) => {
    if (!name.startsWith('late')) return f.waitForEvent(name)
    asked(name)
    return Symbol('timeout')
  }
  // A step module gives back its id and the round its step's name says it ran in; `skip` steps give back nothing.
  const modules = ctx.files
    .filter((file) => file.binding)
    .map((file) => {
      const id = file.path.replace(/^.*\/|\.ts$/g, '')
      const fn = () => {
        const round = / \[(\d+)\]$/.exec(inStep.getStore() ?? '')?.[1] ?? '-'
        return id.startsWith('skip') ? undefined : `${id}:${round}`
      }
      return [file.binding!, fn] as const
    })
  const names = ['flow', 'stepArgs', 'env', 'event', 'waitForEventOrTimeout', ...Object.keys(payload), ...modules.map(([b]) => b)] // prettier-ignore
  const values = [flow, (x: unknown) => x, {}, { payload }, waitForEventOrTimeout, ...Object.values(payload), ...modules.map(([, fn]) => fn)] // prettier-ignore
  const varName = ctx.varName(top.id)
  const body = `${code}\nreturn typeof ${varName} === 'undefined' ? undefined : ${varName};`
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (
    ...args: string[]
  ) => (...values: unknown[]) => Promise<unknown>
  ran.value = await new AsyncFunction(...names, body)(...values)
  return { ...ran, code }
}

const loop = (id: string, data: Record<string, unknown>) => node(id, 'loop', data)
const times = (id: string, count = 3) => loop(id, { loopType: 'times', count })
const fan = (id: string) => node(id, 'parallel')

const CASES: [string, WorkflowIR, Record<string, unknown>?][] = [
  [
    'a forEach loop with a step and a sleep',
    graph(
      [
        loop('each', { loopType: 'forEach', collection: 'rows', itemVar: 'row' }),
        step('work'),
        sleep('nap'),
      ],
      [edge('each', 'work', 'body'), edge('work', 'nap')],
    ),
    { rows: ['a', 'b'] },
  ],
  [
    'a while loop with a wait for an event',
    graph(
      [loop('poll', { loopType: 'while', condition: '_loop_i < 2' }), node('gate', 'wait_for_event', { eventType: 'go', timeout: '1 hour' })], // prettier-ignore
      [edge('poll', 'gate', 'body')],
    ),
  ],
  [
    'a loop with a break',
    graph(
      [times('each', 5), step('work'), node('stop', 'break', { condition: 'work === "work:1"' })],
      [edge('each', 'work', 'body'), edge('work', 'stop')],
    ),
  ],
  [
    'a parallel with steps in its arms',
    graph([fan('fan'), step('a'), step('b')], [edge('fan', 'a'), edge('fan', 'b')]),
  ],
  [
    'a parallel inside a loop',
    graph(
      [times('each', 2), fan('fan'), step('a'), step('b')],
      [edge('each', 'fan', 'body'), edge('fan', 'a'), edge('fan', 'b')],
    ),
  ],
  [
    'a loop inside a parallel’s arm',
    graph(
      [fan('fan'), times('each', 2), step('work'), step('other')],
      [edge('fan', 'each'), edge('each', 'work', 'body'), edge('fan', 'other')],
    ),
  ],
  [
    'a loop with a step in a branch’s arm',
    graph(
      [times('each'), node('pick', 'branch', { branches: [{ label: 'odd', condition: '_loop_i % 2 === 1' }] }), step('deep')], // prettier-ignore
      [edge('each', 'pick', 'body'), edge('pick', 'deep', 'odd')],
    ),
  ],
  [
    'a loop with a try/catch',
    graph(
      [times('each', 2), node('guard', 'try_catch'), step('risky'), step('rescue')],
      [
        edge('each', 'guard', 'body'),
        edge('guard', 'risky', 'try'),
        edge('guard', 'rescue', 'catch'),
      ],
    ),
  ],
]

describe('loops and parallels follow the rules of Workflows', () => {
  it.each(CASES)(
    '%s: no step inside another step, and every name its own',
    async (_what, ir, payload) => {
      const ran = await run(ir, payload)
      expect(ran.names.length).toBeGreaterThan(0)
      expect(ran.nested).toEqual([])
      expect(new Set(ran.names).size).toBe(ran.names.length)
    },
  )

  it.each([
    ['a loop', graph([times('each'), inline('note')], [edge('each', 'note', 'body')])],
    ['a parallel', graph([fan('fan'), inline('one'), inline('two')], [edge('fan', 'one'), edge('fan', 'two')])], // prettier-ignore
  ])('runs %s of inline code only as plain code, with no step around it', async (_what, ir) => {
    const ran = await run(ir)
    expect(ran.names).toEqual([])
    expect(ran.blocks).toEqual([`${ir.nodes[0]!.id} (${ir.nodes[0]!.id})`])
  })
})

describe('a loop’s value', () => {
  it('is one entry per round', async () => {
    const ir = graph([times('each')], [])
    ir.nodes.push(step('work'))
    ir.edges.push(edge('each', 'work', 'body'))
    expect((await run(ir)).value).toEqual(['work:0', 'work:1', 'work:2'])
  })

  it('is null for a round where nothing gave a value, counting a step in a branch’s arm', async () => {
    const ir = CASES.find(([what]) => what === 'a loop with a step in a branch’s arm')![1]
    expect((await run(ir)).value).toEqual([null, 'deep:1', null])
  })

  it('keeps the value of the round that hit a break', async () => {
    const ir = CASES.find(([what]) => what === 'a loop with a break')![1]
    expect((await run(ir)).value).toEqual(['work:0', 'work:1'])
  })

  it.each([
    ['an event arrives, the step in its event arm gives the value', 'gate', ['work:0', 'work:1']],
    ['the wait times out, it gives none', 'late', [null, null]],
  ])('takes a wait’s arms after the wait: when %s', async (_when, waitId, expected) => {
    const ir = graph(
      [
        times('each', 2),
        node(waitId, 'wait_for_event', { eventType: 'go', timeout: '1 hour' }),
        step('work'),
      ],
      [edge('each', waitId, 'body'), edge(waitId, 'work', 'onEvent')],
    )
    expect((await run(ir)).value).toEqual(expected)
  })

  it('is null for a round whose step gave back nothing', async () => {
    const ir = graph(
      [times('each', 2), step('work'), step('skip_after')],
      [edge('each', 'work', 'body'), edge('work', 'skip_after')],
    )
    // The last node that gave a value: `skip_after` gave back nothing, so `work` stands.
    expect((await run(ir)).value).toEqual(['work:0', 'work:1'])
  })

  it('takes a parallel’s value in the round it ran, unchanged', async () => {
    const ir = CASES.find(([what]) => what === 'a parallel inside a loop')![1]
    expect((await run(ir)).value).toEqual([
      [
        { status: 'fulfilled', value: 'a:0' },
        { status: 'fulfilled', value: 'b:0' },
      ],
      [
        { status: 'fulfilled', value: 'a:1' },
        { status: 'fulfilled', value: 'b:1' },
      ],
    ])
  })
})

describe('a value only some readers name', () => {
  const whole = (id: string) =>
    step(id, 'export default async function run({ inputs }) { return Object.keys(inputs); }')
  it.each<[string, WorkflowIR]>([
    [
      'a step after a branch’s paths meet reads inputs whole',
      graph(
        [
          node('gate', 'branch', { branches: [{ label: 'y', condition: 'ok' }, { label: 'n', condition: '' }] }), // prettier-ignore
          step('a1'),
          step('a2'),
          whole('j'),
        ],
        [edge('gate', 'a1', 'y'), edge('gate', 'a2', 'n'), edge('a1', 'j'), edge('a2', 'j')],
      ),
    ],
    [
      'a step after a wait’s paths meet reads inputs whole',
      graph(
        [
          node('late', 'wait_for_event', { eventType: 'go', timeout: '1 hour' }),
          step('ev'),
          step('to'),
          whole('j'),
        ],
        [edge('late', 'ev', 'onEvent'), edge('late', 'to', 'onTimeout'), edge('ev', 'j'), edge('to', 'j')], // prettier-ignore
      ),
    ],
    [
      'a step after a try/catch reads inputs whole',
      graph(
        [node('t', 'try_catch'), step('a'), step('c'), whole('j')],
        [edge('t', 'a', 'try'), edge('t', 'c', 'catch'), edge('t', 'j', 'then')],
      ),
    ],
    [
      'a step after the paths meet is named like a path’s step that nothing reads',
      graph(
        [
          node('gate', 'branch', { branches: [{ label: 'y', condition: 'ok' }, { label: 'n', condition: '' }] }), // prettier-ignore
          { ...step('p1'), name: 'tell' },
          step('p2'),
          { ...step('tell_after'), id: 'tell', name: 'after' },
        ],
        [edge('gate', 'p1', 'y'), edge('gate', 'p2', 'n'), edge('p1', 'tell'), edge('p2', 'tell')],
      ),
    ],
  ])('runs every path when %s', async (_shape, ir) => {
    for (const ok of [true, false]) await expect(run(ir, { ok })).resolves.toBeDefined()
  })
})

describe('a parallel’s value', () => {
  it('is one allSettled entry per arm, in the order they were connected', async () => {
    const ir = CASES.find(([what]) => what === 'a parallel with steps in its arms')![1]
    expect((await run(ir)).value).toEqual([
      { status: 'fulfilled', value: 'a:-' },
      { status: 'fulfilled', value: 'b:-' },
    ])
  })
})

describe('a Function’s loops', () => {
  it('keep a while loop’s counter to themselves, so two loops side by side parse', () => {
    // Body steps that read the index and give no value: the loops build no list.
    const counted = (id: string) => [
      loop(id, { loopType: 'while', condition: '_loop_i < 2' }),
      step(`${id}_work`, 'const seen = inputs.index;'),
    ]
    const ir = graph(
      [...counted('first'), ...counted('second')],
      [
        edge('first', 'first_work', 'body'),
        edge('first', 'second'),
        edge('second', 'second_work', 'body'),
      ],
    )
    const ctx = createGenerationContext(ir.nodes)
    const generate = (id: string) =>
      generateNodeCode(
        ir.nodes.find((n) => n.id === id)!,
        ir,
        ctx,
        undefined,
        undefined,
        'script',
      )
    const code = `${generate('first')}\n${generate('second')}`
    expect(code.match(/let _loop_i = 0;/g)).toHaveLength(2)
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (body: string) => unknown // prettier-ignore
    expect(() => new AsyncFunction(code)).not.toThrow()
  })
})

describe('an Exit inside a parallel’s arm in a loop', () => {
  // The arm is a function of its own, so the Exit cannot `break` the loop from there: it marks the
  // round as the last and ends its arm, the other arms finish, and the loop stops after that round.
  const exitInArm = (armSteps: 'steps' | 'inline') =>
    graph(
      [
        times('each', 4),
        fan('fan'),
        armSteps === 'steps' ? step('a') : inline('a'),
        node('stop', 'break', { condition: '_loop_i === 1' }),
        armSteps === 'steps' ? step('b') : inline('b'),
      ],
      [edge('each', 'fan', 'body'), edge('fan', 'a'), edge('a', 'stop'), edge('fan', 'b')],
    )

  it.each([
    ['a workflow', 'workflow'],
    ['a Function', 'script'],
  ] as const)('stops the loop after the round it fired in: %s', async (_kind, mode) => {
    const ran = await run(exitInArm('steps'), {}, mode)
    // Two rounds ran (0 and 1), each with both arms' steps.
    expect(ran.names.filter((name) => name.startsWith('a (a)'))).toHaveLength(2)
    expect(ran.names.filter((name) => name.startsWith('b (b)'))).toHaveLength(2)
    // The round the Exit fired in keeps the parallel's value: every arm ran that round.
    const rounds = ran.value as { status: string }[][]
    expect(rounds).toHaveLength(2)
    expect(rounds.map((round) => round.map((arm) => arm.status))).toEqual([
      ['fulfilled', 'fulfilled'],
      ['fulfilled', 'fulfilled'],
    ])
  })

  it.each([
    ['in a string', 'const note = "_loop_exit";'],
    ['as a property', 'const seen = { _loop_exit: 1 }._loop_exit;'],
  ])('declares no stop flag for inline code that names it %s', async (_how, code) => {
    const ir = graph([times('each', 2), node('note', 'step', { code, inline: true })], [edge('each', 'note', 'body')]) // prettier-ignore
    const ran = await run(ir)
    expect(ran.code).not.toContain('let _loop_exit')
  })

  it('runs arms of inline code as plain code, so a replay sets the stop again', async () => {
    const ran = await run(exitInArm('inline'))
    expect(ran.code).toContain('await flow.block("fan (fan)"')
    expect(ran.blocks.filter((name) => name === 'fan (fan)')).toHaveLength(2)
  })

  it('stops through a parallel inside another parallel’s arm', async () => {
    const ir = graph(
      [times('each', 4), fan('outer'), fan('inner'), step('a'), node('stop', 'break', { condition: '_loop_i === 1' }), step('b'), step('after'), step('c')], // prettier-ignore
      [
        edge('each', 'outer', 'body'),
        edge('outer', 'inner'),
        edge('inner', 'a'),
        edge('a', 'stop'),
        edge('inner', 'b'),
        edge('inner', 'after', 'then'),
        edge('outer', 'c'),
      ],
    )
    const ran = await run(ir)
    // `after` follows the inner parallel in the outer arm: it runs in round 0, and not once the Exit fired.
    expect(ran.names.filter((name) => name.startsWith('after (after)'))).toEqual([
      'after (after) [0]',
    ])
    expect(ran.names.filter((name) => name.startsWith('c (c)'))).toHaveLength(2)
  })
})

describe('an Exit after a join, written once in a function each arm calls', () => {
  // The nodes after a branch's join are a function of their own: an Exit there can't `break` or
  // end the body itself. It returns a stop signal, and the arm's call leaves as the Exit would.
  const gate = (id: string, condition: string) =>
    node(id, 'branch', {
      branches: [
        { label: 'a', condition },
        { label: 'b', condition: '' },
      ],
    })
  const joined = (stop: Record<string, unknown>) => [
    gate('gate', '_loop_i % 2 === 0'),
    step('a'),
    step('b'),
    step('j'),
    node('stop', 'break', stop),
  ]
  const joinEdges = [
    edge('gate', 'a', 'a'),
    edge('gate', 'b', 'b'),
    edge('a', 'j'),
    edge('b', 'j'),
    edge('j', 'stop'),
  ]

  it.each([
    ['a workflow', 'workflow'],
    ['a Function', 'script'],
  ] as const)('leaves the loop around the branch in the round it fired: %s', async (_k, mode) => {
    const ir = graph(
      [times('each', 4), ...joined({ condition: '_loop_i === 1' })],
      [edge('each', 'gate', 'body'), ...joinEdges],
    )
    const ran = await run(ir, {}, mode)
    expect(ran.code.match(/flow\.step\(["`]j \(j\)/g)).toHaveLength(1)
    // Rounds 0 and 1 ran; a workflow names each step by its round.
    expect(ran.names.map((name) => name.replace(/ \[\d+\]$/, ''))).toEqual([
      'a (a)',
      'j (j)',
      'b (b)',
      'j (j)',
    ])
  })

  it('stops the loop from a parallel’s arm, after the round’s other arms finish', async () => {
    const ir = graph(
      [times('each', 4), fan('fan'), ...joined({ condition: '_loop_i === 1' }), step('c')],
      [edge('each', 'fan', 'body'), edge('fan', 'gate'), ...joinEdges, edge('fan', 'c')],
    )
    const ran = await run(ir)
    expect(ran.names.filter((name) => name.startsWith('j (j)'))).toEqual(['j (j) [0]', 'j (j) [1]'])
    expect(ran.names.filter((name) => name.startsWith('c (c)'))).toHaveLength(2)
  })

  it('ends a parallel’s arm outside a loop, as an Exit there did', async () => {
    const ir = graph(
      [fan('fan'), ...joined({}), step('after'), step('c')].map((each) =>
        each.id === 'gate' ? gate('gate', 'true') : each,
      ),
      [edge('fan', 'gate'), ...joinEdges, edge('gate', 'after', 'then'), edge('fan', 'c')],
    )
    const ran = await run(ir)
    expect(ran.names).toContain('j (j)')
    expect(ran.names).toContain('c (c)')
    expect(ran.names).not.toContain('after (after)')
  })
})

describe('a join’s shared nodes', () => {
  it('get a name an arm sets for itself from that arm, and undefined from an arm without it', async () => {
    const ir = graph(
      [
        node('gate', 'branch', {
          branches: [
            { label: 'a', condition: 'pick' },
            { label: 'b', condition: '' },
          ],
        }),
        node('set', 'step', { code: 'const message = "hi"', inline: true }),
        step('b'),
        node('j', 'step', { code: 'record = message ?? "none"', inline: true }),
      ],
      [edge('gate', 'set', 'a'), edge('gate', 'b', 'b'), edge('set', 'j'), edge('b', 'j')],
    )
    for (const [pick, seen] of [
      [true, 'hi'],
      [false, 'none'],
    ] as const) {
      const box = { record: '' }
      const ran = await run(
        {
          ...ir,
          nodes: ir.nodes.map((each) =>
            each.id === 'j'
              ? { ...each, data: { ...each.data, code: 'box.record = message ?? "none"' } }
              : each,
          ),
        },
        { pick, box },
      )
      expect(ran.code).toContain('const $$join_j = async ({ message }) => {')
      expect(box.record).toBe(seen)
    }
  })
})

describe('a return after a join', () => {
  // Inline code after a join runs in the function the paths call: its `return` must still end the
  // run (or the parallel's path) with its value, not only that function.
  const pick = node('gate', 'branch', {
    branches: [
      { label: 'a', condition: 'pick' },
      { label: 'b', condition: '' },
    ],
  })
  const say = (id: string, code: string) => node(id, 'step', { code, inline: true })
  const returning = (extra: WorkflowNode[] = [], tail: WorkflowEdge[] = [edge('m', 'j')]) =>
    graph(
      [pick, say('a', 'const m1 = 1'), say('b', 'const m2 = 2'), ...extra, say('j', 'return { done: pick }')],
      [edge('gate', 'a', 'a'), edge('gate', 'b', 'b'), edge('a', extra[0]?.id ?? 'j'), edge('b', extra[0]?.id ?? 'j'), ...(extra.length ? tail : [])],
    ) // prettier-ignore

  it.each([
    ['a workflow', 'workflow'],
    ['a Function', 'script'],
  ] as const)('ends the run with its value in %s, on either path', async (_kind, mode) => {
    for (const chosen of [true, false]) {
      expect((await run(returning(), { pick: chosen }, mode)).value).toEqual({ done: chosen })
    }
  })

  it('ends the run with its value when an Exit that did not fire comes first', async () => {
    const ir = returning([node('m', 'break', { condition: 'false' })])
    expect((await run(ir, { pick: true })).value).toEqual({ done: true })
  })

  it('gives its value to the parallel path it ends', async () => {
    const base = returning()
    const ir = graph([fan('fan'), ...base.nodes, step('c')], [edge('fan', 'gate'), ...base.edges, edge('fan', 'c')]) // prettier-ignore
    const paths = (await run(ir, { pick: true })).value as { status: string; value?: unknown }[]
    expect(paths[0]).toEqual({ status: 'fulfilled', value: { done: true } })
  })
})

describe('an inline step, run in flow.inline or pasted as it is', () => {
  const code = (id: string, text: string) => node(id, 'step', { code: text, inline: true })
  /** A try around the steps, its catch saying what went wrong: what the steps see is in `out`. */
  async function runInTry(steps: WorkflowNode[]) {
    const chain = steps.slice(1).map((s, i) => edge(steps[i]!.id, s.id))
    const ir = graph(
      [node('guard', 'try_catch'), ...steps, code('caught', 'out.push(`caught ${err}`)')],
      [edge('guard', steps[0]!.id, 'try'), edge('guard', 'caught', 'catch'), ...chain],
    )
    const out: unknown[] = []
    const ran = await run(ir, { out })
    return { out, ...ran }
  }

  it.each<[string, string[], unknown[]]>([
    ['consts listed over two lines', ['const a = 1,\n  b = 2', 'out.push(a + b)'], [3]],
    [
      'a function after a line ending in a string',
      ["const BASE = 'x'\nfunction url(p) { return BASE + p }", "out.push(url('/y'))"],
      ['x/y'],
    ],
    [
      'a let a closure shares',
      [
        'let attempts = 0\nconst bump = () => { attempts += 1 }',
        'bump(); bump()',
        'out.push(attempts)',
      ],
      [2],
    ],
    [
      'a let a later step sets and a closure reads',
      [
        "let mode = 'test'\nconst isLive = () => mode === 'live'",
        "mode = 'live'",
        'out.push(isLive())',
      ],
      [true],
    ],
  ])('gives the nodes after it %s, as the code wrote them', async (_, texts, expected) => {
    const { out } = await runInTry(texts.map((text, i) => code(`s${i}`, text)))
    expect(out).toEqual(expected)
  })

  it('hands back the consts it declares from flow.inline', async () => {
    const {
      out,
      code: generated,
      inline,
    } = await runInTry([
      code('parse', 'const order = { total: 5 }\nconst { total } = order'),
      code('use', 'out.push(total)'),
    ])
    expect(generated).toContain('const { order, total } = await flow.inline("parse (parse)"')
    expect(inline).toEqual(['parse (parse)', 'use (use)'])
    expect(out).toEqual([5])
  })

  it('reports a step that throws as failed, and the catch path still runs', async () => {
    const { out, failed } = await runInTry([code('parse', "const order = JSON.parse('{')")])
    expect(failed).toEqual(['parse (parse)'])
    expect(out).toEqual([expect.stringMatching(/^caught SyntaxError/)])
  })
})
