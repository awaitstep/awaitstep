import { describe, expect, it } from 'vitest'
import type { WorkflowNode } from '@awaitstep/ir'
import { buildWorkflowContextDts } from '../monaco/context-dts'
import { bareScopeNames, reassignableScopeNames, stepScope } from '../step-scope'

function node(
  id: string,
  type = 'step',
  data: Record<string, unknown> = {},
  name = id,
): WorkflowNode {
  const base = type === 'step' ? { code: 'return 1;' } : {}
  return {
    id,
    type,
    name,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data: { ...base, ...data },
  }
}

describe('stepScope', () => {
  it('lists the earlier top-level steps by their variable names, in run order', () => {
    const ir = {
      nodes: [node('a', 'step', {}, 'fetch user'), node('b'), node('c')],
      edges: [
        { id: 'e1', source: 'a', target: 'b' },
        { id: 'e2', source: 'b', target: 'c' },
      ],
      entryNodeId: 'a',
    }
    expect(stepScope(ir, 'c', 'workflow')).toEqual({
      varName: 'c',
      upstream: ['fetch_user', 'b'],
      bindings: [],
      status: 'ok',
      returned: false,
      exportKey: 'c',
    })
    expect(stepScope(ir, 'a', 'workflow').upstream).toEqual([])
  })

  it('lists what the containers around the step bind: a loop’s item and index, a catch arm’s error', () => {
    const ir = {
      nodes: [
        node('each', 'loop', { loopType: 'forEach', itemVar: 'row', collection: 'rows' }),
        node('body'),
        node('guard', 'try_catch'),
        node('risky'),
        node('fallback'),
      ],
      edges: [
        { id: 'e1', source: 'each', target: 'body', label: 'body' },
        { id: 'e2', source: 'each', target: 'guard', label: 'then' },
        { id: 'e3', source: 'guard', target: 'risky', label: 'try' },
        { id: 'e4', source: 'guard', target: 'fallback', label: 'catch' },
      ],
      entryNodeId: 'each',
    }
    expect(stepScope(ir, 'body', 'workflow').bindings).toEqual(['row', 'index'])
    expect(stepScope(ir, 'risky', 'workflow').bindings).toEqual([])
    expect(stepScope(ir, 'fallback', 'workflow').bindings).toEqual(['error'])
  })

  it('gives an inline step the names it reads bare, without the loop counter', () => {
    const ir = {
      nodes: [
        node('each', 'loop', { loopType: 'forEach', itemVar: 'row', collection: 'rows' }),
        node('body', 'step', { inline: true, code: 'const total = row.n' }),
        node('after'),
      ],
      edges: [
        { id: 'e1', source: 'each', target: 'body', label: 'body' },
        { id: 'e2', source: 'body', target: 'after' },
      ],
      entryNodeId: 'each',
    }
    expect(stepScope(ir, 'body', 'workflow').bindings).toEqual(['row'])
    expect(stepScope(ir, 'after', 'workflow')).toMatchObject({
      upstream: ['total'],
      bindings: ['row', 'index'],
    })
  })

  it('names only variables that hold a value: not a branch, not a step without a return', () => {
    const ir = {
      nodes: [
        node('gate', 'branch', { branches: [{ label: 'yes', condition: 'true' }] }),
        node('log', 'step', { code: 'console.log(1);' }),
        node('after'),
      ],
      edges: [
        { id: 'e1', source: 'gate', target: 'log', label: 'then' },
        { id: 'e2', source: 'log', target: 'after' },
      ],
      entryNodeId: 'gate',
    }
    expect(stepScope(ir, 'after', 'workflow').upstream).toEqual([])
  })

  it('leaves out a step inside a container unless a function returns it, which hoists it', () => {
    const ir = {
      nodes: [
        node('gate', 'branch', { branches: [{ label: 'yes', condition: 'true' }] }),
        node('inner'),
        node('shared', 'step', { export: true }),
        node('after'),
      ],
      edges: [
        { id: 'e1', source: 'gate', target: 'inner', label: 'yes' },
        { id: 'e2', source: 'inner', target: 'shared' },
        { id: 'e3', source: 'gate', target: 'after', label: 'then' },
      ],
      entryNodeId: 'gate',
    }
    expect(stepScope(ir, 'after', 'script').upstream).toEqual(['shared'])
    // A workflow hoists nothing, so the block keeps its child.
    expect(stepScope(ir, 'after', 'workflow').upstream).toEqual([])
  })

  it('reads the response key from the plan: the valid exportAs, else the variable name, deduped', () => {
    const ir = {
      nodes: [
        node('a', 'step', { export: true, exportAs: 'User' }, 'fetch user'),
        node('b', 'step', { export: true, exportAs: '2bad' }),
        node('c', 'step', { export: true, exportAs: 'User' }),
      ],
      edges: [
        { id: 'e1', source: 'a', target: 'b' },
        { id: 'e2', source: 'b', target: 'c' },
      ],
      entryNodeId: 'a',
    }
    expect(stepScope(ir, 'a', 'script')).toMatchObject({ returned: true, exportKey: 'User' })
    expect(stepScope(ir, 'b', 'script')).toMatchObject({ returned: true, exportKey: 'b' })
    expect(stepScope(ir, 'c', 'script')).toMatchObject({ returned: true, exportKey: 'User_2' })
  })

  it('says a switched-on step without a return is not returned, naming the key it would get', () => {
    const ir = {
      nodes: [node('a', 'step', { export: true, code: 'console.log(1);' })],
      edges: [],
      entryNodeId: 'a',
    }
    expect(stepScope(ir, 'a', 'script')).toMatchObject({ returned: false, exportKey: 'a' })
  })

  it('is not fooled by a cycle nothing reaches', () => {
    const ir = {
      nodes: [node('a'), node('b'), node('u', 'loop'), node('s')],
      edges: [
        { id: 'e1', source: 'a', target: 'b' },
        { id: 'e2', source: 'u', target: 's', label: 'body' },
        { id: 'e3', source: 's', target: 'u' },
      ],
      entryNodeId: 'a',
    }
    expect(stepScope(ir, 'b', 'script')).toMatchObject({ status: 'ok', upstream: ['a'] })
  })

  it('reports a defect as an error, not as a cycle', () => {
    const broken = { ...node('a'), data: undefined as unknown as Record<string, unknown> }
    const ir = {
      nodes: [broken, node('b')],
      edges: [{ id: 'e1', source: 'a', target: 'b' }],
      entryNodeId: 'a',
    }
    expect(stepScope(ir, 'b', 'script').status).toBe('error')
  })

  it('never throws on a cycle: it says so and lists nothing', () => {
    const ir = {
      nodes: [node('a'), node('b')],
      edges: [
        { id: 'e1', source: 'a', target: 'b' },
        { id: 'e2', source: 'b', target: 'a' },
      ],
      entryNodeId: 'a',
    }
    expect(stepScope(ir, 'b', 'workflow')).toEqual({
      varName: 'b',
      upstream: [],
      bindings: [],
      status: 'cycle',
      returned: false,
      exportKey: 'b',
    })
  })
})

describe('bareScopeNames', () => {
  const ir = {
    nodes: [
      node('each', 'loop', { loopType: 'forEach', itemVar: 'invoice', collection: 'rows' }),
      node('tally', 'step', { inline: true, code: 'const total = invoice.amount' }),
      node('guard', 'try_catch'),
      node('risky'),
      node('fallback', 'step', { inline: true, code: 'console.log(err, total)' }),
    ],
    edges: [
      { id: 'e1', source: 'each', target: 'tally', label: 'body' },
      { id: 'e2', source: 'each', target: 'guard', label: 'then' },
      { id: 'e3', source: 'guard', target: 'risky', label: 'try' },
      { id: 'e4', source: 'guard', target: 'fallback', label: 'catch' },
    ],
    entryNodeId: 'each',
  }

  it('names what inline code reads bare: the loop’s item, a catch arm’s error, an inline step’s own names', () => {
    expect(bareScopeNames(ir)).toEqual(['invoice', 'err', 'total'])
  })

  it('is declared to the editor, so a save is not held back for an unknown name', () => {
    const dts = buildWorkflowContextDts({
      kind: 'workflow',
      nameStyle: 'typed',
      nodes: ir.nodes,
      envVarNames: [],
      bindings: [],
      // A name the graph already declares, and an item name still being typed.
      scopeNames: [...bareScopeNames(ir), 'risky', 'my item', 'class'],
      resolveDefinition: () => undefined,
    })
    for (const name of ['total', 'invoice', 'err']) {
      expect(dts).toContain(`declare const ${name}: any;`)
    }
    expect(dts.match(/declare const risky:/g)).toHaveLength(1)
    expect(dts).not.toContain('my item')
    expect(dts).not.toContain('declare const class')
  })

  it('names a condition’s block names in a graph with no inline step: a catch arm’s error, a loop’s item', () => {
    const conditions = {
      nodes: [
        node('each', 'loop', { loopType: 'forEach', itemVar: 'row', collection: 'rows' }),
        node('stop', 'break', { condition: 'row.last' }),
        node('guard', 'try_catch'),
        node('risky'),
        node('why', 'branch', { branches: [{ label: 'declined', condition: 'err.message' }] }),
      ],
      edges: [
        { id: 'e1', source: 'each', target: 'stop', label: 'body' },
        { id: 'e2', source: 'each', target: 'guard', label: 'then' },
        { id: 'e3', source: 'guard', target: 'risky', label: 'try' },
        { id: 'e4', source: 'guard', target: 'why', label: 'catch' },
      ],
      entryNodeId: 'each',
    }
    expect(bareScopeNames(conditions)).toEqual(['row', 'err'])
  })

  it('reads a step’s unsaved code too, so a name typed in one file is in scope for the next', () => {
    const drafts = new Map([['tally', 'const total = invoice.amount\nconst vat = total * 0.2']])
    expect(bareScopeNames(ir, (id) => drafts.get(id))).toEqual(['invoice', 'err', 'total', 'vat'])
  })

  it('declares a name an inline step sets with let or var as reassignable, and the rest as constant', () => {
    // `total += x` in a later step was refused as "a constant", which holds a save in Code.
    const nodes = [
      node('start', 'step', { inline: true, code: 'let total = 0\nvar seen = []\nconst cap = 10' }),
      node('each', 'loop', { loopType: 'forEach', itemVar: 'invoice', collection: 'rows' }),
      node('add', 'step', { inline: true, code: 'total += invoice.amount' }),
    ]
    const graph = {
      nodes,
      edges: [
        { id: 'e1', source: 'start', target: 'each' },
        { id: 'e2', source: 'each', target: 'add', label: 'body' },
      ],
      entryNodeId: 'start',
    }
    const drafts = new Map([['add', 'let note = ""\ntotal += invoice.amount']])
    const reassignableNames = reassignableScopeNames(nodes, (id) => drafts.get(id))
    expect(reassignableNames).toEqual(['total', 'seen', 'note'])
    const dts = buildWorkflowContextDts({
      kind: 'workflow',
      nameStyle: 'typed',
      nodes,
      envVarNames: [],
      bindings: [],
      scopeNames: bareScopeNames(graph, (id) => drafts.get(id)),
      reassignableNames,
      resolveDefinition: () => undefined,
    })
    for (const name of ['total', 'seen', 'note']) expect(dts).toContain(`declare let ${name}: any;`)
    for (const name of ['cap', 'invoice']) expect(dts).toContain(`declare const ${name}: any;`)
  })

  it('keeps a step’s own `let` reassignable when the step has the same name', () => {
    const nodes = [node('total', 'step', { inline: true, code: 'let total = 0' })]
    const dts = buildWorkflowContextDts({
      kind: 'workflow',
      nameStyle: 'typed',
      nodes,
      envVarNames: [],
      bindings: [],
      reassignableNames: reassignableScopeNames(nodes),
      resolveDefinition: () => undefined,
    })
    expect(dts).toContain('declare let total:')
    expect(dts).not.toContain('declare const total:')
  })
})
