import { describe, expect, it } from 'vitest'
import type { Edge, WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { generateUniversalWorkflow } from '../graph/universal.js'
import {
  alwaysLeaves,
  inlineReturnProblems,
  leavesUnconditionally,
  returnsFromBody,
} from '../inline-returns.js'

const inline = (id: string, code: string): WorkflowNode => ({
  id,
  type: 'step',
  name: id,
  position: { x: 0, y: 0 },
  version: '1.0.0',
  data: { inline: true, code },
})
const step = (id: string): WorkflowNode => ({ ...inline(id, ''), data: { code: 'return 1' } })
const container = (id: string, type: string): WorkflowNode => ({
  ...step(id),
  type,
  data: {},
})
const graph = (nodes: WorkflowNode[], edges: [string, string, string?][]): WorkflowIR => ({
  metadata: { name: 'w', version: 1, createdAt: '', updatedAt: '' },
  nodes,
  edges: edges.map(([source, target, label], i): Edge => ({ id: `e${i}`, source, target, label })),
  entryNodeId: nodes[0]!.id,
})

describe('returnsFromBody', () => {
  it.each([
    ['a plain return', 'return { total }', true],
    ['a return in an if', 'if (a) { return 1 }', true],
    ['a return in a loop', 'for (const x of xs) { if (x) { return x } }', true],
    ['a return in try', 'try { return 1 } catch { log() }', true],
    ['a return in for await', 'for await (const x of xs) { return x }', true],
    ['a return after a string saying return', "const s = 'return'; return s", true],
    ['an arrow function', 'const f = () => { return 1 }', false],
    ['a callback', 'const ys = xs.map((x) => { return x * 2 })', false],
    ['a function declaration', 'function g(a) { return a }', false],
    ['a method', 'const o = { m() { return 1 } }', false],
    ['a class method', 'class A { m() { return 1 } }', false],
    ['a comment and a string', "// return early\nconst x = 'return'", false],
    ['a longer word', 'const returned = 1', false],
    ['a function with a return type', 'function f(): Promise<number> { return 1 }', false],
    ['a method with a return type', 'const o = { m(): string[] { return [] } }', false],
    ['an arrow with a return type', 'const f = (x: number): number => { return x }', false],
    ['return as a property', 'it.return(); const o = { return: 1 }', false],
    ['a block after a ternary', 'const x = c ? (1) : 2\n{ return 1 }', true],
    ['a generic function with a return type', 'function f<T>(x: T): T { return x }', false],
    ['a return in a case’s block', 'switch (k) { case String("a"): { return 1 } }', true],
  ])('%s', (_, code, expected) => {
    expect(returnsFromBody(code)).toBe(expected)
  })
})

// Code after a statement that always leaves never runs: the end mark is left out
// there (the run tracker closes the node when the run ends), kept everywhere else.
describe('leavesUnconditionally', () => {
  it.each([
    ['a last return, no semicolons', 'console.log(1234, x)\nreturn x', true],
    ['a return with a semicolon before', 'log(x); return x;', true],
    ['a return after a block', 'if (a) { log() }\nreturn x', true],
    ['a throw', "throw new Error('no')", true],
    ['a break', 'if (done) { log() }\nbreak', true],
    ['a continue', 'continue', true],
    ['a return of an object over lines', 'return {\n  a: 1,\n}', true],
    ['a return in a braceless if', 'if (a) return x\nlog()', false],
    ['a return in a braceless if over lines', 'if (a)\n  return x', false],
    ['a return in a braceless else', 'if (a) { log() } else return x', false],
    ['a break in a braceless loop', 'for (const x of xs) break', false],
    ['a break in a braceless for await', 'for await (const x of xs) break\nlog()', false],
    ['a regular expression the masking misses', 'if (x) /break/.test(s) ? a() : b()', false],
    ['else as a property', 'o.else\nreturn y', true],
    ['a labelled break', 'done: break done\nlog()', false],
    ['a return in a braced if', 'if (a) { return x }', false],
    ['a return in a callback', 'xs.forEach((x) => { return x })', false],
    ['a return in a function', 'function f() { return 1 }', false],
    ['a return in a string or comment', "// return early\nconst s = 'return'", false],
    ['return as a property', 'it.return(); const o = { return: 1 }', false],
    ['a longer word', 'const returned = 1', false],
  ])('%s', (_, code, expected) => {
    expect(leavesUnconditionally(code)).toBe(expected)
  })

  it('generates no end mark after code that always leaves', () => {
    const source = generateUniversalWorkflow(graph([inline('exit', 'log(x)\nreturn x')], []))
    expect(source).toContain('flow.mark("exit (exit)", "start");')
    expect(source).not.toContain('flow.mark("exit (exit)", "end");')
  })
})

describe('alwaysLeaves', () => {
  it.each([
    ['a last return', 'log(x)\nreturn x', true],
    ['a throw', "throw new Error('no')", true],
    ['an if and else that both return', 'if (a) {\n  return 1\n} else {\n  return 2\n}', true],
    ['an else-if chain that ends in else, all returning', 'if (a) { return 1 } else if (b) { throw e } else { return 3 }', true], // prettier-ignore
    ['a chain nested in an arm', 'if (a) { if (b) { return 1 } else { return 2 } } else { return 3 }', true], // prettier-ignore
    ['code before the chain', 'log()\nif (a) { mark()\n return 1 } else { return 2 }', true],
    ['an if without an else', 'if (a) { return 1 }', false],
    [
      'an else-if chain without a final else',
      'if (a) { return 1 } else if (b) { return 2 }',
      false,
    ],
    ['one arm that runs on', 'if (a) { return 1 } else { log() }', false],
    [
      'an arm whose return is in a braceless if',
      'if (a) { if (b) return 1 } else { return 2 }',
      false,
    ],
    ['a return in a braceless if over lines', 'if (a)\n  return x', false],
    [
      'a chain that is the body of a loop',
      'while (x) if (a) { return 1 } else { return 2 }',
      false,
    ],
    ['a return only in a callback', 'xs.map((x) => { return x })', false],
    ['a return only in a string', "log('return')", false],
    ['a loop that returns inside', 'for (const x of xs) { return x }', false],
  ])('%s', (_, code, expected) => {
    expect(alwaysLeaves(code)).toBe(expected)
  })

  it('reads an if/else nested thousands deep as maybe running on, without running out of stack', () => {
    const depth = 3_000
    const code = 'if (a) {'.repeat(depth) + 'return 1' + '} else { throw e }'.repeat(depth)
    expect(alwaysLeaves(code)).toBe(false)
  })
})

const loop = (id: string): WorkflowNode => ({
  ...step(id),
  type: 'loop',
  data: { loopType: 'times', count: 2 },
})

describe('inlineReturnProblems', () => {
  it.each<[string, WorkflowNode[], [string, string, string?][]]>([
    ['the last step', [step('a'), inline('x', 'return 1')], [['a', 'x']]],
    [
      'the last of a parallel path, before the join',
      [container('p', 'parallel'), inline('x', 'return 1'), step('z'), step('join')],
      [
        ['p', 'x', 'a'],
        ['p', 'z', 'b'],
        ['x', 'join'],
        ['z', 'join'],
      ],
    ],
    [
      'the join of a branch at the end of the run',
      [container('br', 'branch'), step('y'), step('n'), inline('x', 'return 1')],
      [
        ['br', 'y', 'yes'],
        ['br', 'n', 'no'],
        ['y', 'x'],
        ['n', 'x'],
      ],
    ],
    [
      'each path of a branch at the end of the run',
      [container('br', 'branch'), inline('x', 'return 1'), inline('y', 'return 2')],
      [
        ['br', 'x', 'yes'],
        ['br', 'y', 'no'],
      ],
    ],
    ['a step no path reaches', [step('a'), inline('x', 'return 1')], []],
  ])('lets %s return', (_, nodes, edges) => {
    expect(inlineReturnProblems(graph(nodes, edges))).toEqual([])
  })

  it.each<[string, WorkflowNode[], [string, string, string?][]]>([
    ['with a step after it', [inline('x', 'return 1'), step('after')], [['x', 'after']]],
    [
      'in a catch path with a step after the try/catch',
      [container('tc', 'try_catch'), step('work'), inline('x', 'return 1'), step('after')],
      [
        ['tc', 'work', 'try'],
        ['tc', 'x', 'catch'],
        ['tc', 'after', 'then'],
      ],
    ],
    [
      'mid-way along a parallel path',
      [container('p', 'parallel'), inline('x', 'return 1'), step('more'), step('z')],
      [
        ['p', 'x', 'a'],
        ['x', 'more'],
        ['p', 'z', 'b'],
      ],
    ],
    ['in a loop body, even at its end', [loop('l'), inline('x', 'return 1')], [['l', 'x', 'body']]],
  ])('refuses a return %s', (_, nodes, edges) => {
    expect(inlineReturnProblems(graph(nodes, edges))).toEqual([
      {
        path: 'nodes.x.data.code',
        nodeId: 'x',
        message:
          'Inline step "x" returns while more is still to run: the `return` ends the run (or the loop or parallel path it is in) there and skips the rest. Remove the `return`, or make it a module step.',
      },
    ])
  })

  it('refuses a Function returning its own response when values are marked to return', () => {
    const marked: WorkflowNode = { ...step('a'), data: { code: 'return 1', export: true } }
    const ir = { ...graph([marked, inline('x', 'return 2')], [['a', 'x']]), kind: 'script' }
    expect(inlineReturnProblems(ir).map((problem) => problem.message)).toEqual([
      'Inline step "x" returns the Function\'s response, so the values marked "Return this value" would not be sent. Remove the `return`, or turn those switches off.',
    ])
    expect(inlineReturnProblems({ ...ir, kind: undefined })).toEqual([])
  })

  it('skips a graph with a cycle, which validation reports', () => {
    const ir = graph(
      [inline('a', 'return 1'), step('b')],
      [
        ['a', 'b'],
        ['b', 'a'],
      ],
    )
    expect(inlineReturnProblems(ir)).toEqual([])
  })

  it('stays quick on loops nested many deep in a Function', () => {
    const depth = 30
    const loops = Array.from({ length: depth }, (_, i) => loop(`l${i}`))
    const nodes = [...loops, container('nap', 'sleep'), inline('x', 'return 1')]
    const edges: [string, string, string?][] = [
      ...loops.slice(1).map((l, i): [string, string, string] => [`l${i}`, l.id, 'body']),
      [`l${depth - 1}`, 'nap', 'body'],
      ['l0', 'x', 'then'],
    ]
    const started = performance.now()
    inlineReturnProblems({ ...graph(nodes, edges), kind: 'script' })
    expect(performance.now() - started).toBeLessThan(2000)
  })
})
