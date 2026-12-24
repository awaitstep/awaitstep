import { describe, expect, it } from 'vitest'
import { validateIR, type WorkflowIR, type WorkflowNode } from '@awaitstep/ir'
import { generatedCodeProblems } from '../generated-code-problems.js'
import { generateUniversalFunction, generateUniversalWorkflow } from '../graph/universal.js'
import { stepsRun } from './fixtures/steps-run.js'

function step(id: string, name: string): WorkflowNode {
  return {
    id,
    type: 'step',
    name,
    version: '1.0.0',
    provider: 'cloudflare',
    position: { x: 0, y: 0 },
    data: { code: `export default async function ${name}() { return 1 }\n` },
  }
}

function workflow(nodes: WorkflowNode[], edges: WorkflowIR['edges']): WorkflowIR {
  return {
    kind: 'workflow',
    irVersion: 4,
    metadata: { name: 'w', version: 1, createdAt: 't', updatedAt: 't' },
    nodes,
    edges,
    entryNodeId: nodes[0]!.id,
  } as WorkflowIR
}

/** The text between two markers of the generated code. */
function between(code: string, from: string, to: string): string {
  const start = code.indexOf(from)
  return code.slice(start, code.indexOf(to, start + from.length))
}

describe('an arm leading straight into the node the other arm ends at', () => {
  it('runs it on the wait’s timeout path, and after sunny on its event path', () => {
    const wait: WorkflowNode = {
      ...step('w', 'Wait'),
      type: 'wait_for_event',
      data: {
        eventType: 'sunny',
        timeout: '30 seconds',
        onEventNode: 'sunny',
        onTimeoutNode: 'hello',
      },
    }
    const code = generateUniversalWorkflow(
      workflow(
        [wait, step('sunny', 'Sunny'), step('hello', 'Hello')],
        [
          { id: 'e', source: 'w', target: 'sunny', label: 'onEvent' },
          { id: 't', source: 'w', target: 'hello', label: 'onTimeout' },
          { id: 'sh', source: 'sunny', target: 'hello' },
        ],
      ),
    )
    const timeout = between(code, 'typeof Wait === "symbol"', '} else {')
    const event = between(code, '} else {', '\n    }')
    // Written once, before the paths split, and called at the end of each.
    expect(code.split('$Hello(').length - 1).toBe(1)
    expect(code.indexOf('const $$join_Hello = async')).toBeLessThan(
      code.indexOf('typeof Wait === "symbol"'),
    )
    expect(timeout).toContain('await $$join_Hello();')
    expect(event.indexOf('$Sunny(')).toBeLessThan(event.indexOf('await $$join_Hello();'))
  })

  it('runs it on each branch arm the same way', () => {
    const branch: WorkflowNode = {
      ...step('br', 'Gate'),
      type: 'branch',
      data: {
        branches: [
          { label: 'yes', condition: 'true' },
          { label: 'no', condition: '' },
        ],
      },
    }
    const code = generateUniversalWorkflow(
      workflow(
        [branch, step('x', 'Prep'), step('j', 'Join')],
        [
          { id: 'a', source: 'br', target: 'j', label: 'yes' },
          { id: 'b', source: 'br', target: 'x', label: 'no' },
          { id: 'xj', source: 'x', target: 'j' },
        ],
      ),
    )
    expect(code.split('$Join(').length - 1).toBe(1)
    expect(between(code, 'if (true) {', '} else {')).toContain('await $$join_Join();')
    const no = between(code, '} else {', '\n    }')
    expect(no.indexOf('$Prep(')).toBeLessThan(no.indexOf('await $$join_Join();'))
  })
})

describe('shared nodes after a join that end the run on every path', () => {
  const inline = (id: string, code: string): WorkflowNode => ({
    ...step(id, id),
    data: { inline: true, code },
  })
  const gate = (id: string): WorkflowNode => ({
    ...step(id, id),
    type: 'branch',
    data: {
      branches: [
        { label: 'vip', condition: 'vip' },
        { label: 'regular', condition: '' },
      ],
    },
  })
  /** Two paths into `send`, then a second branch whose arms are given. */
  const graph = (second: string, third: string) =>
    workflow(
      [
        gate('first'),
        inline('greet', "const message = 'Welcome back'"),
        inline('note', "const message = 'Hi'"),
        inline('send', 'log(message)'),
        gate('again'),
        inline('second', second),
        inline('third', third),
      ],
      [
        { id: 'a', source: 'first', target: 'greet', label: 'vip' },
        { id: 'b', source: 'first', target: 'note', label: 'regular' },
        { id: 'c', source: 'greet', target: 'send' },
        { id: 'd', source: 'note', target: 'send' },
        { id: 'e', source: 'send', target: 'again' },
        { id: 'f', source: 'again', target: 'second', label: 'vip' },
        { id: 'g', source: 'again', target: 'third', label: 'regular' },
      ],
    )

  it('returns what they return, with no way on to mark', () => {
    const code = generateUniversalWorkflow(graph('return { message }', 'return { message }'))
    expect(code).not.toContain('return $$join_send;')
    expect(code).not.toContain('$$left_send')
    expect(code.split('return await $$join_send({ message });').length - 1).toBe(2)
  })

  it('leaves a loop after them when every arm exits it', () => {
    const exit = (id: string): WorkflowNode => ({ ...step(id, id), type: 'break', data: {} })
    const ir = graph('', '')
    ir.nodes = [
      inline('pre', 'const xs = [1, 2]'),
      { ...step('loop', 'loop'), type: 'loop', data: { loopType: 'forEach', collection: 'xs', itemVar: 'item' } }, // prettier-ignore
      ...ir.nodes.filter((node) => node.id !== 'second' && node.id !== 'third'),
      exit('second'),
      exit('third'),
    ]
    ir.entryNodeId = 'pre'
    ir.edges = [
      { id: 'p', source: 'pre', target: 'loop' },
      { id: 'l', source: 'loop', target: 'first', label: 'body' },
      ...ir.edges,
    ]
    const code = generateUniversalWorkflow(ir)
    expect(code).not.toContain('$$left_send')
    expect(code.split('await $$join_send({ message });\n').length - 1).toBe(2)
    expect(code.split(/await \$\$join_send\(\{ message \}\);\s*break;/).length - 1).toBe(2)
  })

  it('writes no output after them in a Function when every arm returns', () => {
    const code = generateUniversalFunction({
      ...graph('return { message }', 'return { message }'),
      kind: 'script',
    })
    expect(code.split('return await $$join_send({ message });').length - 1).toBe(2)
    expect(code).not.toContain('return {};')
  })

  it('keeps a Function’s output after code whose return is a braceless if’s', () => {
    const code = generateUniversalFunction({
      ...workflow([inline('last', 'if (ready)\n  return { done: true }')], []),
      kind: 'script',
    })
    expect(code).toContain('return {};')
  })

  it('keeps the way on when one arm runs on', () => {
    const code = generateUniversalWorkflow(graph('return { message }', 'log(message)'))
    expect(code).toContain('return $$join_send;')
    expect(code.split('if ($$left_send !== $$join_send) return $$left_send;').length - 1).toBe(2)
  })
})

describe('a merge one arm reaches through a block’s way on', () => {
  it('runs it after the block in that arm, and alone in the other', () => {
    const branch: WorkflowNode = {
      ...step('br', 'Gate'),
      type: 'branch',
      data: {
        branches: [
          { label: 'yes', condition: 'true' },
          { label: 'no', condition: '' },
        ],
      },
    }
    const loop: WorkflowNode = {
      ...step('lp', 'Each'),
      type: 'loop',
      data: { loopType: 'times', count: 2 },
    }
    const code = generateUniversalWorkflow(
      workflow(
        [branch, loop, step('in', 'Inner'), step('j', 'Join')],
        [
          { id: 'y', source: 'br', target: 'j', label: 'yes' },
          { id: 'n', source: 'br', target: 'lp', label: 'no' },
          { id: 'b', source: 'lp', target: 'in', label: 'body' },
          { id: 't', source: 'lp', target: 'j', label: 'then' },
        ],
      ),
    )
    expect(code.split('$Join(').length - 1).toBe(1)
    expect(between(code, 'if (true) {', '} else {')).toContain('await $$join_Join();')
    const no = code.slice(code.indexOf('} else {'))
    expect(no.indexOf('$Inner(')).toBeLessThan(no.indexOf('await $$join_Join();'))
  })
})

describe('merges the generator and IR validation judge alike', () => {
  const gate = (): WorkflowNode => ({
    ...step('br', 'Gate'),
    type: 'branch',
    data: {
      branches: [
        { label: 'a', condition: 'true' },
        { label: 'b', condition: '' },
      ],
    },
  })

  it('takes the node an arm leads straight into when the arms meet at two', () => {
    const ir = workflow(
      [gate(), step('j', 'Join'), step('b1', 'Prep'), step('k', 'Last')],
      [
        { id: 'a', source: 'br', target: 'j', label: 'a' },
        { id: 'b', source: 'br', target: 'b1', label: 'b' },
        { id: 'bj', source: 'b1', target: 'j' },
        { id: 'bk', source: 'b1', target: 'k' },
        { id: 'jk', source: 'j', target: 'k' },
      ],
    )
    expect(validateIR(ir).ok).toBe(true)
    const code = generateUniversalWorkflow(ir)
    expect(code.split('$Join(').length - 1).toBe(1)
    expect(code.split('await $$join_Join();').length - 1).toBe(2)
  })

  it('refuses a branch arm under a label that isn’t one of its conditions', () => {
    const ir = workflow(
      [gate(), step('b1', 'Prep'), step('j', 'Join')],
      [
        { id: 'a', source: 'br', target: 'b1', label: 'a' },
        { id: 'z', source: 'br', target: 'j', label: 'z' },
        { id: 'bj', source: 'b1', target: 'j' },
      ],
    )
    expect(validateIR(ir).ok).toBe(false)
  })

  it('refuses a wait whose arm field names a node that is gone', () => {
    const wait: WorkflowNode = {
      ...step('w', 'Wait'),
      type: 'wait_for_event',
      data: { eventType: 'x', timeout: '30 seconds', onEventNode: 'ghost' },
    }
    const ir = workflow(
      [wait, step('t1', 'Late'), step('j', 'Join')],
      [
        { id: 'e', source: 'w', target: 'j', label: 'onEvent' },
        { id: 't', source: 'w', target: 't1', label: 'onTimeout' },
        { id: 'tj', source: 't1', target: 'j' },
      ],
    )
    expect(validateIR(ir).ok).toBe(false)
  })
})

describe('a node reached from outside the arms that meet at it', () => {
  const branch = (id: string, name: string, arms: [label: string, condition: string][]) => ({
    ...step(id, name),
    type: 'branch',
    data: { branches: arms.map(([label, condition]) => ({ label, condition })) },
  })
  const edge = (source: string, target: string, label?: string) => ({
    id: `${source}-${target}-${label ?? ''}`,
    source,
    target,
    ...(label !== undefined && { label }),
  })

  // Each case: the graph, then the steps a run takes for given step values, as the canvas draws them.
  it.each<[string, WorkflowNode[], WorkflowIR['edges'], [Record<string, unknown>, string[]][]]>([
    [
      'an inner branch’s merge that an outer arm also leads to',
      [
        step('f', 'Fetch'),
        branch('paid', 'Paid', [
          ['not paid', '!Fetch.paid'],
          ['paid', ''],
        ]),
        step('remind', 'Remind'),
        branch('stock', 'Stock', [
          ['in stock', 'Fetch.inStock'],
          ['out', ''],
        ]),
        step('ship', 'Ship'),
        step('back', 'Backorder'),
        step('log', 'Log'),
      ],
      [
        edge('f', 'paid'),
        edge('paid', 'remind', 'not paid'),
        edge('paid', 'stock', 'paid'),
        edge('stock', 'ship', 'in stock'),
        edge('stock', 'back', 'out'),
        edge('remind', 'log'),
        edge('ship', 'log'),
        edge('back', 'log'),
      ],
      [
        [{ paid: false }, ['f', 'remind', 'log']],
        [{ paid: true, inStock: true }, ['f', 'ship', 'log']],
        [{ paid: true, inStock: false }, ['f', 'back', 'log']],
      ],
    ],
    [
      'the merge of a branch with no else that its then also leads to',
      [
        step('f', 'Fetch'),
        branch('gate', 'Gate', [
          ['a', 'Fetch.a'],
          ['b', 'Fetch.b'],
        ]),
        step('x', 'X'),
        step('y', 'Y'),
        step('j', 'Join'),
      ],
      [
        edge('f', 'gate'),
        edge('gate', 'x', 'a'),
        edge('gate', 'y', 'b'),
        edge('x', 'j'),
        edge('y', 'j'),
        edge('gate', 'j', 'then'),
      ],
      [
        [{ a: true }, ['f', 'x', 'j']],
        [{ b: true }, ['f', 'y', 'j']],
        [{}, ['f', 'j']],
      ],
    ],
    [
      'the merge of a branch with an else that its then also leads to, inside an outer arm',
      [
        step('f', 'Fetch'),
        branch('outer', 'Outer', [
          ['go', 'Fetch.go'],
          ['skip', ''],
        ]),
        branch('inner', 'Inner', [
          ['x', 'Fetch.x'],
          ['y', ''],
        ]),
        step('x', 'X'),
        step('y', 'Y'),
        step('j', 'Join'),
        step('s', 'Skip'),
      ],
      [
        edge('f', 'outer'),
        edge('outer', 'inner', 'go'),
        edge('outer', 's', 'skip'),
        edge('inner', 'x', 'x'),
        edge('inner', 'y', 'y'),
        edge('x', 'j'),
        edge('y', 'j'),
        edge('inner', 'j', 'then'),
      ],
      [
        [{ go: true, x: true }, ['f', 'x', 'j']],
        [{ go: true }, ['f', 'y', 'j']],
        [{}, ['f', 's']],
      ],
    ],
  ])('runs %s once on every path to it', async (_shape, nodes, edges, runs) => {
    const ir = workflow(nodes, edges)
    expect(validateIR(ir).ok).toBe(true)
    expect(generatedCodeProblems(ir)).toEqual([])
    const code = generateUniversalWorkflow(ir)
    for (const [values, steps] of runs) expect(await stepsRun(code, values)).toEqual(steps)
  })
})
