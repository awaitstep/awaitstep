import { describe, expect, it } from 'vitest'
import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { bareNamesRead } from '../code-field-names.js'
import { outOfScopeNameProblems } from '../code-field-scope.js'

const node = (id: string, type: string, data: Record<string, unknown> = {}): WorkflowNode => ({
  id,
  type,
  name: id,
  position: { x: 0, y: 0 },
  version: '1.0.0',
  data,
})
const module = (id: string, body = `return { id: "${id}" }`) =>
  node(id, 'step', { code: `export default async function ({ inputs }) {\n  ${body}\n}` })
const inline = (id: string, code: string) => node(id, 'step', { code, inline: true })
const branch = (id: string, condition: string) =>
  node(id, 'branch', {
    branches: [
      { label: 'yes', condition },
      { label: 'no', condition: '' },
    ],
  })

function graph(nodes: WorkflowNode[], edges: [string, string, string?][]): WorkflowIR {
  return {
    metadata: { name: 'w', version: 1, createdAt: '', updatedAt: '' },
    nodes,
    edges: edges.map(([source, target, label]) => ({
      id: `${source}-${target}`,
      source,
      target,
      ...(label !== undefined && { label }),
    })),
    entryNodeId: nodes[0]!.id,
  }
}

const refused = (ir: WorkflowIR) =>
  outOfScopeNameProblems(ir).map((problem) => [problem.nodeId, problem.path])

describe('bareNamesRead', () => {
  // A name listed here is checked against the scope; one it can't be sure of is left out.
  it.each<[string, string, string[]]>([
    ['names and member reads', 'err && load_order.id > 0', ['err', 'load_order']],
    ['optional chains and fallbacks', 'order?.total ?? fallback', ['order', 'fallback']],
    ['a computed member', 'rows[index].ok', ['rows', 'index']],
    ['a spread', '[...rows, extra]', ['rows', 'extra']],
    ['a template literal’s expressions only', '`${user.name} not ${"x"}`', ['user']],
    ['not an arrow’s parameters', 'orders.some((o) => o.total > limit)', ['orders', 'limit']],
    ['not a typed arrow’s parameters', 'rows.map((r: Row): Out => r.id)', ['rows']],
    ['not a bare arrow parameter', 'rows.every(r => r.ok)', ['rows']],
    [
      'not a function’s parameters or locals',
      'rows.find(function (r) { const k = r.id; return k })',
      ['rows'],
    ],
    ['not object keys', '({ total: sum, count }).total > 0', ['sum', 'count']],
    ['not a typeof operand', "typeof maybe === 'undefined'", []],
    ['not a cast’s type', '(raw as Order).total > 0', ['raw']],
    ['not a generic call’s type', 'parse<Order>(raw).ok', ['parse', 'raw']],
    ['not strings, comments or regular expressions', "/err/.test('error') // error", []],
    ['not a {{ }} expression', '{{inputs.fetch.total}} > 0', []],
    [
      'not a regular expression’s flags',
      '/@example\\.com$/i.test(email) && /x/gu.test(s)',
      ['email', 's'],
    ],
    ['a division, not flags', 'a / b / gi', ['a', 'b', 'gi']],
    ['not a getter’s or method’s name', '({ get n() { return 1 }, async load() {} }).n > 0', []],
    ['not an object type’s names', 'x as { a: B }', ['x']],
    ['not a name with a non-ASCII letter', 'café > 0 && ñame', []],
    [
      'not keywords and literals',
      'true && !null && this && new Date() instanceof Date',
      ['Date', 'Date'],
    ],
  ])('reads %s', (_, expression, names) => {
    expect(bareNamesRead(expression).map((read) => read.name)).toEqual(names)
  })

  it('reads a long expression in linear time', () => {
    const started = performance.now()
    bareNamesRead('a && '.repeat(40_000) + 'b')
    bareNamesRead('(x) => '.repeat(20_000))
    bareNamesRead('const a = 1, '.repeat(20_000))
    bareNamesRead('/* c */ '.repeat(20_000) + '): T =>')
    // Declarations with no end, and lists nested in lists: these took a minute before.
    bareNamesRead('let '.repeat(20_000))
    bareNamesRead('class '.repeat(30_000))
    bareNamesRead('function '.repeat(30_000))
    bareNamesRead('((('.repeat(3_000) + ')))=>'.repeat(3_000))
    // `{{` with no `}}`: each scanned to the end before.
    bareNamesRead('{{'.repeat(50_000))
    bareNamesRead('a {{ '.repeat(20_000))
    // About 0.2 s on a laptop; a shared CI runner has taken 2 s.
    expect(performance.now() - started).toBeLessThan(5_000)
  })
})

describe('outOfScopeNameProblems', () => {
  const tryCatch = (catchNodes: WorkflowNode[], catchEdges: [string, string, string?][] = []) =>
    graph(
      [node('guard', 'try_catch'), module('load_order'), ...catchNodes],
      [['guard', 'load_order', 'try'], ['guard', catchNodes[0]!.id, 'catch'], ...catchEdges],
    )

  it('refuses the catch path’s error read as `error`, saying it is `err`', () => {
    const problems = outOfScopeNameProblems(
      tryCatch([branch('why_failed', "error.message.includes('declined')")]),
    )
    expect(problems).toEqual([
      {
        path: 'nodes.why_failed.data.branches.0.condition',
        nodeId: 'why_failed',
        message:
          'Branch "why_failed" reads `error` in its "yes" condition, which isn\'t defined where it runs. In a catch path the error is `err`.',
      },
    ])
  })

  it.each<[string, WorkflowIR, string[][]]>([
    [
      'a try path’s value read in the catch path',
      tryCatch([branch('why_failed', 'load_order.id > 0')]),
      [['why_failed', 'nodes.why_failed.data.branches.0.condition']],
    ],
    [
      'a value set after the branch',
      graph([branch('gate', 'later.ok'), module('later')], [['gate', 'later', 'yes']]),
      [['gate', 'nodes.gate.data.branches.0.condition']],
    ],
    [
      'a forEach loop’s own item in its collection',
      graph(
        [node('each', 'loop', { loopType: 'forEach', itemVar: 'row', collection: 'row.items' })],
        [],
      ),
      [['each', 'nodes.each.data.collection']],
    ],
    [
      'a while loop reading a name nothing defines',
      graph([node('poll', 'loop', { loopType: 'while', condition: '!finished' })], []),
      [['poll', 'nodes.poll.data.condition']],
    ],
    [
      'an Exit reading a name nothing defines',
      graph(
        [
          node('rows', 'loop', { loopType: 'times', count: 2 }),
          node('stop', 'break', { condition: 'done' }),
        ],
        [['rows', 'stop', 'body']],
      ),
      [['stop', 'nodes.stop.data.condition']],
    ],
    [
      'a step module reading an input no node gives it',
      graph([module('first'), module('second', 'return inputs.missing')], [['first', 'second']]),
      [['second', 'nodes.second.data.code']],
    ],
    [
      '`inputs` in a condition, which only a step module has',
      graph([module('a'), branch('gate', 'inputs.a.total > 100')], [['a', 'gate']]),
      [['gate', 'nodes.gate.data.branches.0.condition']],
    ],
    [
      '`err` outside a catch path',
      graph(
        [
          node('guard', 'try_catch'),
          module('charge'),
          module('log'),
          branch('after', 'err?.message'),
        ],
        [
          ['guard', 'charge', 'try'],
          ['guard', 'log', 'catch'],
          ['guard', 'after', 'then'],
        ],
      ),
      [['after', 'nodes.after.data.branches.0.condition']],
    ],
    [
      'a catch path’s step reading a try path’s value',
      tryCatch([module('notify', 'return inputs.load_order.id')]),
      [['notify', 'nodes.notify.data.code']],
    ],
  ])('refuses %s', (_, ir, expected) => {
    expect(refused(ir)).toEqual(expected)
  })

  it.each<[string, WorkflowIR]>([
    [
      'the catch error and an earlier value',
      graph(
        [
          module('load_order'),
          node('guard', 'try_catch'),
          module('charge'),
          branch('why_failed', "err && load_order.id > 0 && err.message.includes('declined')"),
        ],
        [
          ['load_order', 'guard'],
          ['guard', 'charge', 'try'],
          ['guard', 'why_failed', 'catch'],
        ],
      ),
    ],
    [
      'a loop’s item and index in its body',
      graph(
        [
          node('each', 'loop', {
            loopType: 'forEach',
            itemVar: 'row',
            collection: 'event.payload.rows',
          }),
          node('stop', 'break', { condition: 'row.last || _loop_i > 3' }),
        ],
        [['each', 'stop', 'body']],
      ),
    ],
    [
      'what an inline step declares and imports',
      graph(
        [
          inline('setup', "import { z } from 'zod'\nconst limit = 5"),
          branch('gate', 'limit > 2 && z.string().safeParse(env.KEY).success'),
        ],
        [['setup', 'gate']],
      ),
    ],
    [
      'globals and what generated code binds',
      graph(
        [
          branch(
            'gate',
            'Number(env.CUTOFF) > 0 && JSON.stringify(event.payload).length < 100 && new URL(env.HOME).host !== ""',
          ),
        ],
        [],
      ),
    ],
    [
      'a value set on only one path into a join',
      graph(
        [
          branch('gate', 'event.payload.vip'),
          module('bonus'),
          module('join'),
          branch('after', 'bonus?.id'),
        ],
        [
          ['gate', 'bonus', 'yes'],
          ['gate', 'join', 'no'],
          ['bonus', 'join'],
          ['join', 'after'],
        ],
      ),
    ],
    [
      'a step module reading the catch error and a loop item',
      graph(
        [
          node('guard', 'try_catch'),
          module('charge'),
          module('report', 'return inputs.error.message'),
        ],
        [
          ['guard', 'charge', 'try'],
          ['guard', 'report', 'catch'],
        ],
      ),
    ],
    [
      'a var an inline step declares inside a block',
      graph(
        [
          inline(
            'parse',
            'try { var data = JSON.parse(event.payload.raw) } catch {}\nfor (var k in data) {}',
          ),
          branch('gate', 'data && k'),
        ],
        [['parse', 'gate']],
      ),
    ],
    [
      'a Function’s returned value after the try it is set in',
      {
        ...graph(
          [
            node('guard', 'try_catch'),
            node('t1', 'step', {
              code: 'export default async function t1() { return { id: 1 } }\n',
              export: true,
            }),
            module('log'),
            branch('after', 't1?.id'),
            module('use', 'return inputs.t1'),
          ],
          [
            ['guard', 't1', 'try'],
            ['guard', 'log', 'catch'],
            ['guard', 'after', 'then'],
            ['after', 'use', 'yes'],
          ],
        ),
        kind: 'script',
      } as WorkflowIR,
    ],
    [
      'another object’s inputs in a step module',
      graph(
        [
          module('first'),
          module('second', 'return event.payload.inputs.ref ?? form?.inputs.email'),
        ],
        [['first', 'second']],
      ),
    ],
    [
      'a step module whose helper has its own inputs',
      graph(
        [
          module('first'),
          node('second', 'step', {
            code: 'function build(inputs) { return inputs.anything }\nexport default async function ({ inputs }) { return build(inputs) }',
          }),
        ],
        [['first', 'second']],
      ),
    ],
  ])('lets through %s', (_, ir) => {
    expect(refused(ir)).toEqual([])
  })

  it('reads an inline `var` followed by a long run of spaces in linear time', () => {
    const ir = graph(
      [inline('pad', ('var' + ' '.repeat(5_000) + 'z;\n').repeat(20)), branch('gate', 'z')],
      [['pad', 'gate']],
    )
    const started = performance.now()
    expect(refused(ir)).toEqual([])
    // About 25 seconds before.
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  it('lists at most 20 names a field reads, and 200 in all', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `missing${i}`).join(' && ')
    const gates = Array.from({ length: 20 }, (_, i) => branch(`gate${i}`, many(50)))
    const ir = graph(
      gates,
      gates.slice(1).map((gate, i) => [`gate${i}`, gate.id, 'yes'] as [string, string, string]),
    )
    const problems = outOfScopeNameProblems(ir)
    expect(problems).toHaveLength(200)
    expect(problems.filter((problem) => problem.nodeId === 'gate0')).toHaveLength(20)
  })

  it('adds no hint for a name that is also an object’s own (`toString`)', () => {
    const [problem] = outOfScopeNameProblems(graph([branch('gate', 'toString')], []))
    expect(problem!.message).toMatch(/which isn't defined where it runs\.$/)
  })
})
