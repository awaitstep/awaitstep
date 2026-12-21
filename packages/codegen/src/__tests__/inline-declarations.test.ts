import { describe, expect, it } from 'vitest'
import type { WorkflowNode } from '@awaitstep/ir'
import { inlineStepNames, ownScopeNames, topLevelDeclarations } from '../inline-declarations.js'

describe('topLevelDeclarations: long input', () => {
  it('scans a step-sized declaration list in linear time', () => {
    const started = performance.now()
    topLevelDeclarations('const '.repeat(250_000 / 6))
    topLevelDeclarations('let a = 1, '.repeat(20_000))
    // The first scan took seconds at 25,000 characters before.
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  it('reads very deep destructuring as binding nothing instead of overflowing', () => {
    expect(() =>
      topLevelDeclarations('const ' + '['.repeat(10_000) + ']'.repeat(10_000)),
    ).not.toThrow()
    expect(topLevelDeclarations('const [[[a]]] = x')).toEqual(['a'])
  })
})

describe('topLevelDeclarations', () => {
  it('lists what the code declares at its top level', () => {
    expect(
      topLevelDeclarations(
        'const a = 1\nlet { b, c: d = 2, ...e } = o, [f, [g]] = p\nfunction* gen() { const no = 1 }\nclass K {}\nfoo()\nfunction later() {}\nexport async function h() {}',
      ),
    ).toEqual(['a', 'b', 'd', 'e', 'f', 'g', 'gen', 'K', 'later', 'h'])
  })

  // A name missed here is one a later node can't read: it is no longer in the run's scope.
  it.each([
    [
      'a function after a line ending in a string',
      "const BASE = 'https://x'\nfunction url() {}",
      ['BASE', 'url'],
    ],
    [
      'a class after a line ending in a template',
      'const prefix = `job`\nclass Tag {}',
      ['prefix', 'Tag'],
    ],
    [
      'a function after a line ending in a regular expression',
      'const re = /a+/\nfunction match() {}',
      ['re', 'match'],
    ],
    ['a function after a line comment', 'const a = 1 // c\nfunction f() {}', ['a', 'f']],
    ['no function expression after a comment', 'const f = // c\n  function g() {}', ['f']],
    ['a list over two lines', 'const a = 1,\n  b = 2', ['a', 'b']],
    ['a list with a comment after its comma', 'let a = 1, // note\n  b = 2', ['a', 'b']],
    ['a list with a leading comma', 'let a = 1\n  , b = 2', ['a', 'b']],
    ['a list after a string', "const a = 'x',\n  b = 2", ['a', 'b']],
    ['no list into the next statement', 'const a = 1\nfoo()', ['a']],
    [
      'past a regular expression after an if’s condition',
      'if (ok) /{/.test(s)\nconst total = 1',
      ['total'],
    ],
    [
      'past one after a while’s and a for’s',
      'while (x) /}/.exec(y)\nfor (const k of ks) /[{]/.test(k)\nconst t = 1',
      ['t'],
    ],
    [
      'a division after any other bracket',
      'const half = (a + b) / 2\nconst r = f(a) / g(b)',
      ['half', 'r'],
    ],
  ])('reads %s', (_, code, names) => {
    expect(topLevelDeclarations(code)).toEqual(names)
  })
})

describe('topLevelDeclarations: regular expression literals', () => {
  it('does not let a bracket inside a regex move the depth', () => {
    expect(
      topLevelDeclarations('function f() { const r = /}/; const inner = 1 }\nconst x = 1'),
    ).toEqual(['f', 'x'])
    expect(topLevelDeclarations('const re = /[{]/\nconst after = 1')).toEqual(['re', 'after'])
    expect(topLevelDeclarations('const t = s.match(/\\/{/)\nconst z = 2')).toEqual(['t', 'z'])
  })

  it('scans a step-sized line of unclosed regex starts in linear time', () => {
    const started = performance.now()
    topLevelDeclarations('=/['.repeat(83_000))
    // Each unclosed `/[` rescanned the rest of its line before: about 40 s.
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  it('still reads a slash after a value as division', () => {
    expect(topLevelDeclarations('const half = a / 2\nconst b = (c) / 3\nconst d = 4')).toEqual([
      'half',
      'b',
      'd',
    ])
  })
})

describe('inlineStepNames', () => {
  const step = (code: string, inline = true): WorkflowNode => ({
    id: 's',
    type: 'step',
    name: 'S',
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data: { code, inline },
  })

  it("lists an inline step's top-level names once, without its imports", () => {
    expect(
      inlineStepNames(
        step(
          "import { getFakeUser } from '#modules/faker'\n\nconst user = getFakeUser()\nconst { id, email } = user\nlet user2 = 1, user3\nif (user) { const hidden = 1 }",
        ),
      ),
    ).toEqual(['user', 'id', 'email', 'user2', 'user3'])
  })

  it('passes on no reserved word: an anonymous class that extends reads as one', () => {
    expect(inlineStepNames(step('export default class extends Base {}\nconst ok = 1'))).toEqual([
      'ok',
    ])
  })

  it('binds nothing for a step that is not inline', () => {
    expect(inlineStepNames(step('const user = 1', false))).toEqual([])
  })
})

describe('ownScopeNames', () => {
  const step = (code: string): WorkflowNode => ({
    id: 's',
    type: 'step',
    name: 'S',
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data: { code, inline: true },
  })

  it.each([
    ['only consts', 'const a = 1\nconst { b, c } = o\nif (a) { let d = 2 }', ['a', 'b', 'c']],
    ['nothing declared', 'tidy()', []],
    ['consts after an import', "import { x } from 'y'\nconst a = x", ['a']],
  ])('hands back the names of code with %s', (_, code, names) => {
    expect(ownScopeNames(step(code))).toEqual(names)
  })

  // Each of these, run in a callback of its own, would not be what the nodes after it see.
  it.each([
    ['a let a closure shares', 'let attempts = 0\nconst bump = () => { attempts += 1 }'],
    ['a var', 'var r = 1'],
    ['a function, hoisted above the step', 'function f() {}'],
    ['a function after a string line', "const BASE = 'x'\nfunction url() {}"],
    ['a class', 'class K {}'],
    ['an enum', "enum Color { Red = 'red' }"],
    ['a const enum', 'const enum E { A }'],
    ['a namespace', 'namespace N { export const a = 1 }'],
    ['a type alias', 'type Row = { id: string }'],
    ['an interface', 'interface Row { id: string }'],
    ['a declare', 'declare const x: number'],
    ['an abstract class', 'abstract class Base {}'],
    ['a const whose names were not read', 'const = 1'],
  ])('keeps code with %s in the run’s own scope', (_, code) => {
    expect(ownScopeNames(step(code))).toBeNull()
  })
})
