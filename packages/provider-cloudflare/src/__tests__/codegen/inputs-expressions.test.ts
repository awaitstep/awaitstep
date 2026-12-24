import { describe, expect, it } from 'vitest'
import type { ScriptIR, WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { graphExpressionProblems, nodeReaders } from '@awaitstep/codegen'
import { generateScriptBundle, generateWorkflowBundle } from '../../codegen/generate.js'

// `{{inputs.name}}` in a node's field reads the value called `name` where the node runs. What the
// check accepts must be what the generated code has there, in a workflow and in a function alike.

const template = `export default async function(ctx) { return ctx.config.text }`
const options = { templateResolver: { getTemplate: () => template } }
const KINDS = ['workflow', 'script'] as const
type Kind = (typeof KINDS)[number]
type Graph = WorkflowIR | ScriptIR

function node(id: string, type: string, name: string, data: Record<string, unknown>): WorkflowNode {
  return {
    id,
    type,
    name,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data,
  }
}

/** A registry node whose one field is `text`. */
const say = (text: string) => node('say', 'say_it', 'Say It', { text })
const ping = (path: string) =>
  node('ping', 'http_request', 'Ping', { url: `https://x.example/${path}`, method: 'GET' })

function graph(kind: Kind, nodes: WorkflowNode[], pairs: [string, string, string?][]): Graph {
  const ir = {
    metadata: { name: 'T', version: 1, createdAt: '', updatedAt: '' },
    nodes,
    edges: pairs.map(([source, target, label], index) => ({
      id: `e${index}`,
      source,
      target,
      ...(label && { label }),
    })),
    entryNodeId: nodes[0]!.id,
  }
  return (kind === 'script' ? { kind, ...ir } : ir) as Graph
}

/** Every file of the bundle the graph generates, as one text. */
function program(ir: Graph): string {
  const bundle =
    'kind' in ir && ir.kind === 'script'
      ? generateScriptBundle(ir as ScriptIR, options)
      : generateWorkflowBundle(ir as WorkflowIR, options)
  return bundle.files.map((file) => file.source).join('\n')
}

const problems = (ir: Graph) => graphExpressionProblems(ir).map((problem) => problem.message)

describe.each(KINDS)('{{inputs.name}} in a %s', (kind) => {
  it('reads a name an inline step declares, in a registry node, a built-in node and a step', () => {
    const ir = graph(
      kind,
      [
        node('fmt', 'step', 'Format Alert', { code: 'const message = "hi"', inline: true }),
        say('{{inputs.message}}'),
        ping('{{inputs.message}}'),
        node('up', 'step', 'Shout', { code: 'return String({{inputs.message}}).toUpperCase()' }),
      ],
      [
        ['fmt', 'say'],
        ['say', 'ping'],
        ['ping', 'up'],
      ],
    )
    expect(problems(ir)).toEqual([])
    const code = program(ir)
    // The registry node's module is handed the name and takes it out of its own inputs.
    expect(code).toContain('$Say_It({ env, inputs: { message } })')
    expect(code).toContain('const { message } = inputs;')
    expect(code).toContain('"text": message')
    // A built-in node's field stands in the body, where the name is.
    expect(code).toContain('url: `https://x.example/${message}`')
    // A step's module reads it through its inputs, and its call hands it over.
    expect(code).toContain('return String(inputs.message).toUpperCase()')
    expect(code).toMatch(/\$Shout\(stepArgs\(\{ env, event, inputs: \{ message \}, ctx \}\)\)/)
    // Removing or renaming the inline step is told who reads its name.
    expect(nodeReaders(ir as WorkflowIR, 'fmt').map((reader) => reader.nodeId)).toEqual([
      'say',
      'ping',
      'up',
    ])
  })

  it('reads a loop’s item and index under the names the loop’s code gives them', () => {
    const loop = node('lp', 'loop', 'Loop', {
      loopType: 'forEach',
      collection: '[1,2,3]',
      itemVar: 'row',
    })
    const builtin = graph(
      kind,
      [loop, ping('{{inputs.index}}/{{inputs.row}}')],
      [['lp', 'ping', 'body']],
    )
    expect(problems(builtin)).toEqual([])
    const code = program(builtin)
    expect(code).toContain('for (const [_loop_i, row] of ([1,2,3]).entries()) {')
    expect(code).toContain('url: `https://x.example/${_loop_i}/${row}`')

    // A registry node alone in the body: the loop still declares the counter its call hands over.
    const registry = graph(
      kind,
      [loop, say('{{inputs.index}}/{{inputs.row}}')],
      [['lp', 'say', 'body']],
    )
    expect(problems(registry)).toEqual([])
    const withRegistry = program(registry)
    expect(withRegistry).toContain('for (const [_loop_i, row] of ([1,2,3]).entries()) {')
    expect(withRegistry).toContain('$Say_It({ env, inputs: { row, index: _loop_i } })')

    // Outside the loop neither name is there.
    const outside = graph(
      kind,
      [loop, node('in', 'step', 'In', { code: 'return 1' }), ping('{{inputs.row}}')],
      [
        ['lp', 'in', 'body'],
        ['lp', 'ping'],
      ],
    )
    expect(problems(outside)).toEqual([expect.stringContaining('is called “row”')])
  })

  it('reads a catch arm’s error under the name the catch gives it', () => {
    const ir = graph(
      kind,
      [
        node('tc', 'try_catch', 'Guard', {}),
        node('risky', 'step', 'Risky', { code: 'throw new Error("x")' }),
        ping('{{inputs.error.message}}'),
        say('{{inputs.error.message}}'),
      ],
      [
        ['tc', 'risky', 'try'],
        ['tc', 'ping', 'catch'],
        ['ping', 'say'],
      ],
    )
    expect(problems(ir)).toEqual([])
    const code = program(ir)
    expect(code).toContain('url: `https://x.example/${err.message}`')
    expect(code).toContain('$Say_It({ env, inputs: { error: err } })')
    expect(code).toContain('"text": error.message')
  })

  it('writes the name as it is, never as the node whose id it matches', () => {
    const ir = graph(
      kind,
      [
        node('message', 'step', 'Get Price', { code: 'return 5' }),
        node('fmt', 'step', 'Format', {
          code: 'const message = "hi"\nconst total_ = 1\nconst a__b = 2',
          inline: true,
        }),
        ping('{{inputs.message}}/{{inputs.total_}}/{{inputs.a__b}}'),
      ],
      [
        ['message', 'fmt'],
        ['fmt', 'ping'],
      ],
    )
    expect(problems(ir)).toEqual([])
    expect(program(ir)).toContain('url: `https://x.example/${message}/${total_}/${a__b}`')
  })

  it.each([
    ['a misspelt name', '{{inputs.mesage}}', 'mesage'],
    ['a step that returns nothing', '{{inputs.No_Ret}}', 'No_Ret'],
    ['an inline step’s own name, which holds no value', '{{inputs.Format_Alert}}', 'Format_Alert'],
    ['a name declared after the node', '{{inputs.later}}', 'later'],
    ['the inputs object itself', '{{inputs.inputs}}', 'inputs'],
  ])('refuses %s: the generated code has no such name there', (_case, text, name) => {
    const ir = graph(
      kind,
      [
        node('fmt', 'step', 'Format Alert', {
          code: 'const message = "hi"\nconst inputs = 1',
          inline: true,
        }),
        node('noret', 'step', 'No Ret', { code: 'console.log(1)' }),
        say(text),
        node('after', 'step', 'After', { code: 'const later = 2', inline: true }),
      ],
      [
        ['fmt', 'noret'],
        ['noret', 'say'],
        ['say', 'after'],
      ],
    )
    expect(problems(ir)).toEqual([
      `Nothing before this node is called “${name}”. {{inputs.name}} reads an earlier step, or a name an earlier inline step declares.`,
    ])
  })
})

// The nodes after a join are written inside every arm, a loop's body and a parallel's branches in
// their own blocks: a name the generated code would write must be declared where the node runs.
describe.each(KINDS)('a name a field reads must be in scope on every path, in a %s', (kind) => {
  const start = node('start', 'step', 'Start', { code: 'return { n: 1 }' })
  const branch = node('br', 'branch', 'Br', {
    branches: [
      { label: 'a', condition: 'Start.n > 0' },
      { label: 'b', condition: '' },
    ],
  })
  const fmt = node('fmt', 'step', 'Fmt', { code: 'const message = "hi"', inline: true })
  const made = node('made', 'step', 'Made', { code: 'return { id: 1 }' })
  const other = node('other', 'step', 'Other', { code: 'return 2' })
  const joined = (declaring: string, plain: string): [string, string, string?][] => [
    ['start', 'br'],
    ['br', 'fmt', declaring],
    ['fmt', 'made'],
    ['br', 'other', plain],
    ['made', 'ping'],
    ['other', 'ping'],
  ]

  it.each([
    ['the first arm', 'a', 'b'],
    ['a later arm', 'b', 'a'],
  ])('refuses a name only %s into a join sets, and declares nothing for it', (_case, on, off) => {
    const ir = graph(
      kind,
      [start, branch, fmt, made, other, ping('{{inputs.message}}')],
      joined(on, off),
    )
    expect(problems(ir)).toEqual([
      '“message” isn’t set on every path to this node: the one from “Other” doesn’t. Set it before the paths split, or on every path.',
    ])
    expect(program(ir)).not.toMatch(/let message/)
  })

  it('refuses it when the other arm leads straight into the join, naming where that path comes from', () => {
    const ir = graph(
      kind,
      [start, branch, fmt, ping('{{inputs.message ?? "none"}}')],
      [
        ['start', 'br'],
        ['br', 'ping', 'a'],
        ['br', 'fmt', 'b'],
        ['fmt', 'ping'],
      ],
    )
    expect(problems(ir)).toEqual([
      '“message” isn’t set on every path to this node: the one from “Br” doesn’t. Set it before the paths split, or on every path.',
    ])
  })

  it.each([
    [
      'declared before the paths split and assigned on one',
      [
        node('pre', 'step', 'Pre', { code: 'let message = "none"', inline: true }),
        node('set', 'step', 'Set', { code: 'message = "hi"', inline: true }),
      ],
      [
        ['start', 'pre'],
        ['pre', 'br'],
        ['br', 'set', 'a'],
        ['br', 'other', 'b'],
        ['set', 'ping'],
        ['other', 'ping'],
      ],
    ],
    [
      'declared on every path',
      [fmt, node('alt', 'step', 'Alt', { code: 'const message = "yo"', inline: true })],
      [
        ['start', 'br'],
        ['br', 'fmt', 'a'],
        ['br', 'alt', 'b'],
        ['fmt', 'ping'],
        ['alt', 'ping'],
      ],
    ],
  ] as [string, WorkflowNode[], [string, string, string?][]][])(
    'accepts a name %s',
    (_case, nodes, pairs) => {
      const ir = graph(kind, [start, branch, other, ...nodes, ping('{{inputs.message}}')], pairs)
      expect(problems(ir)).toEqual([])
      expect(program(ir).match(/url: `https:\/\/x\.example\/\$\{message\}`/g)).toHaveLength(1)
    },
  )

  it('refuses a step only one path into a join runs', () => {
    const ir = graph(kind, [start, branch, fmt, made, other, ping('{{Made.id}}')], joined('a', 'b'))
    expect(problems(ir)).toEqual([
      '“Made” doesn’t run on every path to this node: the one from “Other” doesn’t. Read it where it runs, or set the value before the paths split.',
    ])
  })

  it.each([
    [
      'a step on another path',
      [branch, made, other],
      [
        ['start', 'br'],
        ['br', 'made', 'a'],
        ['br', 'other', 'b'],
        ['other', 'ping'],
      ],
      '“Made” isn’t in reach of this node: it runs on another path, or inside a block that has ended.',
    ],
    [
      'a step inside a loop that has ended',
      [
        node('each', 'loop', 'Each', { loopType: 'forEach', collection: '[1]', itemVar: 'it' }),
        made,
      ],
      [
        ['start', 'each'],
        ['each', 'made', 'body'],
        ['each', 'ping', 'then'],
      ],
      '“Made” isn’t in reach of this node: it runs on another path, or inside a block that has ended.',
    ],
    [
      'a branch of a parallel that has ended',
      [node('par', 'parallel', 'Par', {}), made, other],
      [
        ['start', 'par'],
        ['par', 'made', 'a'],
        ['par', 'other', 'b'],
        ['par', 'ping', 'then'],
      ],
      '“Made” isn’t in reach of this node: it runs on another path, or inside a block that has ended.',
    ],
    [
      'a step that returns nothing',
      [node('made', 'step', 'Made', { code: 'console.log(1)' })],
      [
        ['start', 'made'],
        ['made', 'ping'],
      ],
      '“Made” holds no value to read.',
    ],
    [
      'a sleep',
      [node('made', 'sleep', 'Made', { duration: '5 seconds' })],
      [
        ['start', 'made'],
        ['made', 'ping'],
      ],
      '“Made” holds no value to read.',
    ],
    [
      'a step that runs later',
      [made],
      [
        ['start', 'ping'],
        ['ping', 'made'],
      ],
      '“Made” runs after this node. Use a step that runs before it.',
    ],
  ] as [string, WorkflowNode[], [string, string, string?][], string][])(
    'refuses %s',
    (_case, nodes, pairs, message) => {
      const ir = graph(kind, [start, ...nodes, ping('{{Made.id}}')], pairs)
      expect(problems(ir)).toEqual([message])
    },
  )

  it.each([
    [
      'before the paths split',
      '{{Start.n}}',
      [
        ['start', 'br'],
        ['br', 'made', 'a'],
        ['br', 'other', 'b'],
        ['made', 'ping'],
        ['other', 'ping'],
      ],
    ],
    [
      'earlier on its own path',
      '{{Made.id}}',
      [
        ['start', 'br'],
        ['br', 'made', 'a'],
        ['made', 'ping'],
        ['br', 'other', 'b'],
      ],
    ],
  ] as [string, string, [string, string, string?][]][])(
    'accepts a step %s',
    (_case, text, pairs) => {
      expect(problems(graph(kind, [start, branch, made, other, ping(text)], pairs))).toEqual([])
    },
  )
})

describe('the paths out of a Wait for Event', () => {
  const wait = node('wait', 'wait_for_event', 'Approval', {
    eventType: 'approved',
    timeout: '1 hour',
  })
  const pairs: [string, string, string?][] = [
    ['wait', 'got', 'onEvent'],
    ['wait', 'late', 'onTimeout'],
    ['got', 'ping'],
    ['late', 'ping'],
  ]
  const got = node('got', 'step', 'Got', { code: 'const answer = "yes"', inline: true })
  const late = node('late', 'step', 'Late', { code: 'return 1' })

  it('refuses a name only one of them sets, read after they join', () => {
    const ir = graph('workflow', [wait, got, late, ping('{{inputs.answer}}')], pairs)
    expect(problems(ir)).toEqual([
      '“answer” isn’t set on every path to this node: the one from “Late” doesn’t. Set it before the paths split, or on every path.',
    ])
  })

  it('accepts the wait’s own result after they join: both have it', () => {
    const ir = graph('workflow', [wait, got, late, ping('{{Approval.payload}}')], pairs)
    expect(problems(ir)).toEqual([])
  })
})

describe('paths through more than one join, and what a field may read when', () => {
  const start = node('start', 'step', 'Start', { code: 'return { n: 1 }' })
  const branch = (id: string) =>
    node(id, 'branch', id.toUpperCase(), {
      branches: [
        { label: 'a', condition: 'Start.n > 0' },
        { label: 'b', condition: '' },
      ],
    })
  const inline = (id: string, code: string) =>
    node(id, 'step', id.toUpperCase(), { code, inline: true })
  const valued = (id: string) => node(id, 'step', id.toUpperCase(), { code: 'return { v: 1 }' })

  it('refuses a name each of two joins in a row gives on one arm only: no path through both other arms has it', () => {
    const ir = graph(
      'workflow',
      [
        start,
        branch('b1'),
        inline('a1', 'const message = 1'),
        valued('x1'),
        valued('j1'),
        branch('b2'),
        inline('c1', 'const message = 2'),
        valued('d1'),
        ping('{{inputs.message}}'),
      ],
      [
        ['start', 'b1'],
        ['b1', 'a1', 'a'],
        ['b1', 'x1', 'b'],
        ['a1', 'j1'],
        ['x1', 'j1'],
        ['j1', 'b2'],
        ['b2', 'c1', 'a'],
        ['b2', 'd1', 'b'],
        ['c1', 'ping'],
        ['d1', 'ping'],
      ],
    )
    expect(problems(ir)).toEqual([
      '“message” isn’t set on every path to this node: the one from “X1” doesn’t. Set it before the paths split, or on every path.',
    ])
  })

  it('refuses, in a function, a returned value read where it was never set', () => {
    // Returned values are declared at the top of a function's body; a field is held to where it is set.
    const ir = graph(
      'script',
      [
        start,
        branch('br'),
        node('made', 'step', 'Made', { code: 'return { v: 1 }', export: true }),
        valued('other'),
        ping('{{Made.v}}'),
      ],
      [
        ['start', 'br'],
        ['br', 'made', 'a'],
        ['br', 'other', 'b'],
        ['br', 'ping', 'then'],
      ],
    )
    expect(problems(ir)).toEqual([
      '“Made” isn’t in reach of this node: it runs on another path, or inside a block that has ended.',
    ])
  })

  it.each([
    [
      'what follows its branch',
      [branch('br'), valued('in1'), valued('after')],
      [
        ['start', 'br'],
        ['br', 'in1', 'a'],
        ['br', 'after', 'then'],
      ],
      'in1',
      '{{AFTER.v}}',
      'AFTER',
    ],
    [
      'the loop it is in',
      [
        node('lp', 'loop', 'Lp', { loopType: 'forEach', collection: '[1]', itemVar: 'it' }),
        valued('in1'),
      ],
      [
        ['start', 'lp'],
        ['lp', 'in1', 'body'],
      ],
      'in1',
      '{{Lp}}',
      'Lp',
    ],
  ] as [string, WorkflowNode[], [string, string, string?][], string, string, string][])(
    'says a node inside a block runs before %s',
    (_case, nodes, pairs, reader, text, name) => {
      const ir = graph('workflow', [start, ...nodes], pairs)
      const at = ir.nodes.findIndex((each) => each.id === reader)
      ir.nodes[at] = {
        ...ir.nodes[at]!,
        type: 'http_request',
        data: { url: `https://x.example/${text}`, method: 'GET' },
      }
      expect(problems(ir)).toEqual([
        `“${name}” runs after this node. Use a step that runs before it.`,
      ])
    },
  )

  it('leaves a node the start does not reach to its own error, not one per value it reads', () => {
    const ir = graph('workflow', [start, valued('alone'), ping('{{Start.n}}')], [['alone', 'ping']])
    expect(problems(ir)).toEqual([])
  })
})
