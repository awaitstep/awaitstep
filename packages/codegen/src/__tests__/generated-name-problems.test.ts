import { describe, expect, it } from 'vitest'
import type { WorkflowIR } from '@awaitstep/ir'
import { MAX_NAME_PROBLEMS, generatedNameProblems } from '../generated-name-problems.js'

function node(
  id: string,
  type: string,
  name: string,
  data: Record<string, unknown>,
): WorkflowIR['nodes'][number] {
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

const META = { name: 'w', version: 1, createdAt: '', updatedAt: '' }

function loopAround(itemVar: string, bodyName: string): WorkflowIR {
  return {
    metadata: META,
    nodes: [
      node('each', 'loop', 'each', { loopType: 'forEach', collection: '[1]', itemVar }),
      node('w', 'step', bodyName, { code: 'return 1' }),
    ],
    edges: [{ id: 'e1', source: 'each', target: 'w', label: 'body' }],
    entryNodeId: 'each',
  }
}

function inline(code: string, ...others: WorkflowIR['nodes']): WorkflowIR {
  return {
    metadata: META,
    nodes: [node('i', 'step', 'Prepare', { code, inline: true }), ...others],
    edges: [],
    entryNodeId: 'i',
  }
}

describe('generatedNameProblems: loop items', () => {
  it('finds a loop item named like a step inside the loop, on the loop', () => {
    expect(generatedNameProblems(loopAround('work', 'work'))).toEqual([
      {
        path: 'nodes.each.data.itemVar',
        nodeId: 'each',
        message:
          'Loop "each" item variable `work` has the same name as step "work" inside this loop. Rename one.',
      },
    ])
  })

  it('clears when either is renamed', () => {
    expect(generatedNameProblems(loopAround('job', 'work'))).toEqual([])
    expect(generatedNameProblems(loopAround('work', 'do work'))).toEqual([])
  })

  it('finds a step nested deeper inside the loop', () => {
    const ir: WorkflowIR = {
      metadata: META,
      nodes: [
        node('outer', 'loop', 'outer', { loopType: 'forEach', collection: '[1]', itemVar: 'work' }),
        node('inner', 'loop', 'inner', { loopType: 'forEach', collection: '[1]', itemVar: 'x' }),
        node('w', 'step', 'work', { code: 'return 1' }),
      ],
      edges: [
        { id: 'e1', source: 'outer', target: 'inner', label: 'body' },
        { id: 'e2', source: 'inner', target: 'w', label: 'body' },
      ],
      entryNodeId: 'outer',
    }
    expect(generatedNameProblems(ir).map((p) => p.nodeId)).toEqual(['outer'])
  })

  it('ignores a step of that name outside the loop', () => {
    const ir = loopAround('work', 'other')
    ir.nodes.push(node('o', 'step', 'work', { code: 'return 1' }))
    expect(generatedNameProblems(ir)).toEqual([])
  })

  it('ignores a node inside the loop that binds no value (a sleep, a step without a return)', () => {
    const sleep = loopAround('pause', 'other')
    sleep.nodes.push(node('p', 'sleep', 'pause', { duration: '1 second' }))
    sleep.edges.push({ id: 'e2', source: 'w', target: 'p' })
    expect(generatedNameProblems(sleep)).toEqual([])
    const silent = loopAround('work', 'work')
    silent.nodes[1]!.data = { code: 'console.log(1)' }
    expect(generatedNameProblems(silent)).toEqual([])
  })
})

describe('generatedNameProblems: a loop item named like a step its list reads', () => {
  const loopOver = (
    collection: string,
    itemVar?: string,
    first = node('o', 'step', 'order', { code: 'return { items: [1] }' }),
  ): WorkflowIR => ({
    metadata: META,
    nodes: [
      first,
      node('each', 'loop', 'Each order', { loopType: 'forEach', collection, itemVar }),
    ],
    edges: [{ id: 'e1', source: first.id, target: 'each' }],
    entryNodeId: first.id,
  })

  it.each([
    '{{order.items}}',
    '{{o.items}}',
    '{{inputs.order.items}}',
    'order.items',
    '(order?.items ?? []).slice(1)',
  ])('finds it in the list %s, on the loop', (collection) => {
    expect(generatedNameProblems(loopOver(collection, 'order'))).toEqual([
      {
        path: 'nodes.each.data.itemVar',
        nodeId: 'each',
        message:
          'Loop "Each order" item variable `order` has the same name as step "order", which its collection reads. Rename one.',
      },
    ])
  })

  it('finds the default item name, and a name an inline step declares', () => {
    const item = node('o', 'step', 'item', { code: 'return { items: [1] }' })
    expect(generatedNameProblems(loopOver('{{item.items}}', undefined, item))).toHaveLength(1)
    const load = node('o', 'step', 'Load', { code: 'const order = { items: [1] }', inline: true })
    expect(generatedNameProblems(loopOver('order.items', 'order', load))).toHaveLength(1)
  })

  it.each([
    ['the item is renamed', '{{order.items}}', 'line'],
    ['the list does not read the step', '[1, 2]', 'order'],
    ['the name is a property or text', 'event.payload.order["order"]', 'order'],
    ['the name is a callback’s own', 'event.payload.list.filter((order) => order.paid)', 'order'],
  ])('says nothing when %s', (_case, collection, itemVar) => {
    expect(generatedNameProblems(loopOver(collection, itemVar))).toEqual([])
  })
})

describe('generatedNameProblems: inline steps', () => {
  it('finds a top-level declaration of a generated name', () => {
    expect(generatedNameProblems(inline('const step = 1'))).toEqual([
      {
        path: 'nodes.i.data.code',
        nodeId: 'i',
        message: 'Inline step "Prepare" declares `step`, which generated code uses. Rename it.',
      },
    ])
  })

  it.each(['const $$join_j = 1', 'let $$left_j', 'var $$join_x = async () => {}'])(
    'finds a name a join’s function binds: %s',
    (code) => {
      expect(generatedNameProblems(inline(code)).map((problem) => problem.nodeId)).toEqual(['i'])
    },
  )

  it('ignores the name in a comment, a string, or a nested scope', () => {
    for (const code of [
      '// const step = 1',
      'const s = "const step = 1"',
      'function f() { const step = 1 }',
      'if (true) { let flow = 2 }',
      'for (const step of [1]) {}',
    ]) {
      expect(generatedNameProblems(inline(code)), code).toEqual([])
    }
  })

  it('finds destructured, comma-separated, function and class declarations', () => {
    const names = (code: string) => generatedNameProblems(inline(code)).map((p) => p.message)
    expect(names('const { a, b: stepArgs } = x')).toHaveLength(1)
    expect(names('const [flow] = x')).toHaveLength(1)
    expect(names('let a = 1, env = 2')).toHaveLength(1)
    expect(names('function waitForEventOrTimeout() {}')).toHaveLength(1)
    expect(names('class createInlineHost {}')).toHaveLength(1)
    expect(names('const { key: renamed } = { key: step }')).toEqual([])
  })

  it('accepts names generated code binds elsewhere but not beside inline code', () => {
    for (const name of ['inputs', 'ctx', 'err', '_results', 'runGraph', 'workflow', 'Env']) {
      expect(generatedNameProblems(inline(`const ${name} = 1`)), name).toEqual([])
    }
  })

  it('reads type arguments, defaults and function expressions as no declaration', () => {
    for (const code of [
      'const m = new Map<string, step>()',
      'const m: Record<string, flow> = {}',
      'const { a = defaults.env } = x',
      'const { a = foo(step) } = x',
      'const fn = function step() {}',
      'const C = class flow {}',
      'obj.class\nlet x = 1',
      'const handler = async () => { const step = 1 }',
    ]) {
      expect(generatedNameProblems(inline(code)), code).toEqual([])
    }
  })

  it('refuses platform, which a function calling another artifact binds', () => {
    expect(generatedNameProblems(inline('const platform = {}'))).toHaveLength(1)
  })

  it('finds an import binding a generated name, but not a runtime import under its own name', () => {
    expect(generatedNameProblems(inline('import step from "x"'))[0]?.message).toBe(
      'Inline step "Prepare" imports `step` from "x", which generated code uses. Rename it with `as`.',
    )
    expect(generatedNameProblems(inline('import { stepArgs } from "#awaitstep/runtime"'))).toEqual(
      [],
    )
    // Another generated module doesn't merge with the runtime import.
    expect(generatedNameProblems(inline('import { stepArgs } from "#awaitstep/env"'))).toHaveLength(
      1,
    )
  })

  function inlineIn(container: WorkflowIR['nodes'][number], label: string, code: string) {
    return {
      metadata: META,
      nodes: [container, node('i', 'step', 'Prepare', { code, inline: true })],
      edges: [{ id: 'e1', source: container.id, target: 'i', label }],
      entryNodeId: container.id,
    } satisfies WorkflowIR
  }
  const loop = node('L', 'loop', 'Repeat', { loopType: 'while', condition: 'true' })
  const tryCatch = node('T', 'try_catch', 'Guard', {})

  it.each([
    ['_loop_i', loop, 'body'],
    ['_loop_turns', loop, 'body'],
    ['_results', loop, 'body'],
    ['_round', loop, 'body'],
    ['_loop_exit', loop, 'body'],
    ['err', tryCatch, 'catch'],
  ])('refuses `%s` inside the block that binds it', (name, container, label) => {
    expect(generatedNameProblems(inlineIn(container, label, `const ${name} = 1`))).toEqual([
      {
        path: 'nodes.i.data.code',
        nodeId: 'i',
        message: `Inline step "Prepare" declares \`${name}\`, which generated code uses. Rename it.`,
      },
    ])
  })

  it.each([
    ['$Fetch', node('f', 'step', 'Fetch', { code: 'return 1' })],
    ['Child__instance', node('c', 'sub_workflow', 'Child', { workflowId: 'w2' })],
  ])('refuses `%s`, which generated code binds for another node', (name, other) => {
    expect(generatedNameProblems(inline(`const ${name} = 1`, other))[0]?.message).toBe(
      `Inline step "Prepare" declares \`${name}\`, which generated code uses. Rename it.`,
    )
  })

  it('accepts `err` in a try block, where nothing binds it', () => {
    expect(generatedNameProblems(inlineIn(tryCatch, 'try', 'const err = 1'))).toEqual([])
  })

  it('leaves step modules alone', () => {
    const ir = inline('x')
    ir.nodes[0]!.data = { code: 'export default async function Prepare() { const step = 1 }' }
    expect(generatedNameProblems(ir)).toEqual([])
  })
})

describe('generatedNameProblems: inline names binding twice', () => {
  const chain = (...nodes: WorkflowIR['nodes']): WorkflowIR => ({
    metadata: META,
    nodes,
    edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: nodes[i]!.id, target: n.id })),
    entryNodeId: nodes[0]!.id,
  })

  it('finds an inline name that is another step’s variable, on the inline step', () => {
    const ir = chain(
      node('i', 'step', 'Prepare', { code: 'const Sync_Contact = 1', inline: true }),
      node('s', 'step', 'Sync Contact', { code: 'return 1' }),
    )
    expect(generatedNameProblems(ir)).toEqual([
      {
        path: 'nodes.i.data.code',
        nodeId: 'i',
        message:
          'Inline step "Prepare" declares `Sync_Contact`, which step "Sync Contact" also binds. Rename one.',
      },
    ])
  })

  it('finds two inline siblings declaring the same name', () => {
    const ir = chain(
      node('a', 'step', 'First', { code: 'const user = 1', inline: true }),
      node('b', 'step', 'Second', { code: 'let user = 2', inline: true }),
    )
    expect(generatedNameProblems(ir).map((p) => p.nodeId)).toEqual(['b'])
  })

  it('allows the same name in two arms of a branch', () => {
    const ir: WorkflowIR = {
      metadata: META,
      nodes: [
        node('gate', 'branch', 'Gate', {
          branches: [
            { label: 'yes', condition: 'true' },
            { label: 'no', condition: '' },
          ],
        }),
        node('a', 'step', 'First', { code: 'const user = 1', inline: true }),
        node('b', 'step', 'Second', { code: 'const user = 2', inline: true }),
      ],
      edges: [
        { id: 'e1', source: 'gate', target: 'a', label: 'yes' },
        { id: 'e2', source: 'gate', target: 'b', label: 'no' },
      ],
      entryNodeId: 'gate',
    }
    expect(generatedNameProblems(ir)).toEqual([])
  })

  it('ignores a step without a value, which binds nothing', () => {
    const ir = chain(
      node('i', 'step', 'Prepare', { code: 'const Sync_Contact = 1', inline: true }),
      node('s', 'step', 'Sync Contact', { code: 'console.log(1)' }),
    )
    expect(generatedNameProblems(ir)).toEqual([])
  })

  it('finds a loop item named like an inline name inside the loop', () => {
    const ir: WorkflowIR = {
      metadata: META,
      nodes: [
        node('each', 'loop', 'each', { loopType: 'forEach', collection: '[1]', itemVar: 'user' }),
        node('i', 'step', 'Prepare', { code: 'const user = 1', inline: true }),
      ],
      edges: [{ id: 'e1', source: 'each', target: 'i', label: 'body' }],
      entryNodeId: 'each',
    }
    expect(generatedNameProblems(ir).map((p) => p.path)).toEqual(['nodes.each.data.itemVar'])
  })
})

describe('generatedNameProblems: inline names across blocks', () => {
  const branch = (id: string) =>
    node(id, 'branch', 'Gate', {
      branches: [
        { label: 'yes', condition: 'true' },
        { label: 'no', condition: '' },
      ],
    })

  it('finds an inline name that a function export nested in a branch hoists', () => {
    const ir = {
      metadata: META,
      kind: 'script',
      nodes: [
        node('i', 'step', 'Prepare', { code: 'const Fetch = 1', inline: true }),
        branch('gate'),
        node('f', 'step', 'Fetch', { code: 'return 2', export: true }),
      ],
      edges: [
        { id: 'e0', source: 'i', target: 'gate' },
        { id: 'e1', source: 'gate', target: 'f', label: 'yes' },
      ],
      entryNodeId: 'i',
    }
    expect(generatedNameProblems(ir).map((p) => p.nodeId)).toEqual(['i'])
  })

  it('finds a merge that redeclares a name from any arm it joins, not only the first', () => {
    const ir: WorkflowIR = {
      metadata: META,
      nodes: [
        branch('gate'),
        node('a', 'step', 'Yes', { code: 'console.log(1)', inline: true }),
        node('b', 'step', 'No', { code: 'const user = 1', inline: true }),
        node('m', 'step', 'Merge', { code: 'const user = 2', inline: true }),
      ],
      edges: [
        { id: 'e1', source: 'gate', target: 'a', label: 'yes' },
        { id: 'e2', source: 'gate', target: 'b', label: 'no' },
        { id: 'e3', source: 'a', target: 'm' },
        { id: 'e4', source: 'b', target: 'm' },
      ],
      entryNodeId: 'gate',
    }
    expect(generatedNameProblems(ir).map((p) => p.nodeId)).toEqual(['m'])
  })

  it('finds an inline step shadowing an outer value that an earlier sibling reads', () => {
    const ir: WorkflowIR = {
      metadata: META,
      nodes: [
        node('u', 'step', 'user', { code: 'return 1' }),
        branch('gate'),
        node('r', 'step', 'Reader', {
          code: 'export default async function Reader({ inputs }) {\n  return inputs.user\n}\n',
        }),
        node('i', 'step', 'Shadow', { code: 'const user = 2', inline: true }),
      ],
      edges: [
        { id: 'e0', source: 'u', target: 'gate' },
        { id: 'e1', source: 'gate', target: 'r', label: 'yes' },
        { id: 'e2', source: 'r', target: 'i' },
      ],
      entryNodeId: 'u',
    }
    expect(generatedNameProblems(ir).map((p) => p.message)).toEqual([
      'Inline step "Shadow" declares `user`, which step "user" also binds. Rename one.',
    ])
  })

  it('does not throw on a cycle', () => {
    const ir: WorkflowIR = {
      metadata: META,
      nodes: [
        node('a', 'step', 'A', { code: 'const user = 1', inline: true }),
        node('b', 'step', 'B', { code: 'return 1' }),
      ],
      edges: [
        { id: 'e1', source: 'a', target: 'b' },
        { id: 'e2', source: 'b', target: 'a' },
      ],
      entryNodeId: 'a',
    }
    expect(() => generatedNameProblems(ir)).not.toThrow()
  })
})

describe('generatedNameProblems: large graphs', () => {
  it('checks a 600-arm branch whose arms and merge share a name within seconds', () => {
    // The cubic check took about 22 s here (6.6 s at 400 arms); the walk takes
    // a fraction of one, with room left for a loaded test run.
    const arms = 600
    const nodes: WorkflowIR['nodes'] = [
      node('gate', 'branch', 'Gate', {
        branches: Array.from({ length: arms }, (_, i) => ({ label: `l${i}`, condition: 'true' })),
      }),
      node('m', 'step', 'Merge', { code: 'const user = 2', inline: true }),
    ]
    const edges: WorkflowIR['edges'] = []
    for (let i = 0; i < arms; i++) {
      nodes.push(node(`a${i}`, 'step', `A${i}`, { code: 'const user = 1', inline: true }))
      edges.push(
        { id: `e${i}`, source: 'gate', target: `a${i}`, label: `l${i}` },
        { id: `f${i}`, source: `a${i}`, target: 'm' },
      )
    }
    const started = performance.now()
    const problems = generatedNameProblems({ metadata: META, nodes, edges, entryNodeId: 'gate' })
    expect(performance.now() - started).toBeLessThan(10_000)
    expect(problems.length).toBeGreaterThan(0)
  }, 15_000)

  it('checks a 2000-step fan-in of distinct names without any scope pass', () => {
    const nodes: WorkflowIR['nodes'] = [node('entry', 'step', 'Entry', { code: 'return 1' })]
    const edges: WorkflowIR['edges'] = []
    for (let i = 0; i < 2000; i++) {
      nodes.push(node(`a${i}`, 'step', `A${i}`, { code: `const v${i} = 1`, inline: true }))
      edges.push(
        { id: `e${i}`, source: 'entry', target: `a${i}` },
        { id: `f${i}`, source: `a${i}`, target: 'join' },
      )
    }
    nodes.push(node('join', 'step', 'Join', { code: 'const user = 1', inline: true }))
    const started = performance.now()
    expect(generatedNameProblems({ metadata: META, nodes, edges, entryNodeId: 'entry' })).toEqual(
      [],
    )
    expect(performance.now() - started).toBeLessThan(2_000)
  })

  it('answers a Function of deep exported steps and many merges without holding every reading', () => {
    // One arm nests 45 parallels around 3,000 returned steps (each hoisted
    // under every container around it); 600 more arms each rejoin at an inline
    // step sharing a name with both paths. Keeping one whole index per reading
    // of a merge took 18 s and over 3 GB on a document of this size, which a
    // save now reads on every request.
    const nodes: WorkflowIR['nodes'] = [node('P', 'parallel', 'P', {})]
    const edges: WorkflowIR['edges'] = []
    const edge = (source: string, target: string, label?: string) =>
      edges.push({ id: `e${edges.length}`, source, target, ...(label && { label }) })
    let last = 'P'
    for (let depth = 0; depth < 45; depth++) {
      nodes.push(node(`L${depth}`, 'parallel', `L${depth}`, {}))
      edge(last, `L${depth}`)
      last = `L${depth}`
    }
    for (let i = 0; i < 3000; i++) {
      nodes.push(node(`s${i}`, 'step', `s${i}`, { code: 'return 1', export: true }))
      edge(last, `s${i}`)
      last = `s${i}`
    }
    for (let i = 0; i < 600; i++) {
      nodes.push(
        node(`b${i}`, 'branch', `b${i}`, {
          branches: [
            { label: 'y', condition: 'a' },
            { label: 'n', condition: '' },
          ],
        }),
        ...['x', 'y', 'm'].map((at) =>
          node(`${at}${i}`, 'step', `${at}${i}`, { code: 'let z', inline: true }),
        ),
      )
      edge('P', `b${i}`)
      edge(`b${i}`, `x${i}`, 'y')
      edge(`b${i}`, `y${i}`, 'n')
      edge(`x${i}`, `m${i}`)
      edge(`y${i}`, `m${i}`)
    }
    const started = performance.now()
    const problems = generatedNameProblems({
      metadata: META,
      nodes,
      edges,
      entryNodeId: 'P',
      kind: 'script',
    })
    expect(performance.now() - started).toBeLessThan(5_000)
    expect(problems).toHaveLength(MAX_NAME_PROBLEMS)
  })

  it('lists a bounded number of problems, however many names clash', () => {
    // A save answers with this list: three steps declaring the same 500 names
    // are 1,000 clashes, and a step can hold tens of thousands.
    const code = `let ${Array.from({ length: 500 }, (_, i) => `a${i}`).join(', ')}`
    const nodes = ['one', 'two', 'three'].map((id) => node(id, 'step', id, { code, inline: true }))
    const problems = generatedNameProblems({
      metadata: META,
      nodes,
      edges: [
        { id: 'e1', source: 'one', target: 'two' },
        { id: 'e2', source: 'two', target: 'three' },
      ],
      entryNodeId: 'one',
    })
    expect(problems).toHaveLength(MAX_NAME_PROBLEMS)
    expect(problems[0]!.message).toBe(
      'Inline step "two" declares `a0`, which step "one" also binds. Rename one.',
    )
  })
})
