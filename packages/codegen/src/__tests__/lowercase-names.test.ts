import type { ArtifactIR, WorkflowNode } from '@awaitstep/ir'
import { describe, expect, it } from 'vitest'
import {
  generatedCodeProblems,
  normalizeStepModules,
  stepModuleProblems,
  toLowercaseNames,
} from '../index.js'

const node = (id: string, type: string, name: string, data: Record<string, unknown> = {}) =>
  ({
    id,
    type,
    name,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data,
  }) as WorkflowNode

function document(nodes: WorkflowNode[], more: Partial<ArtifactIR> = {}): ArtifactIR {
  return {
    irVersion: 4,
    metadata: { name: 'Old', version: 1, createdAt: 'a', updatedAt: 'b' },
    entryNodeId: nodes[0]!.id,
    nodes,
    edges: nodes.slice(1).map((next, index) => ({
      id: `e${index}`,
      source: nodes[index]!.id,
      target: next.id,
    })),
    ...more,
  } as ArtifactIR
}

const code = (result: ReturnType<typeof toLowercaseNames>, id: string) =>
  result.document.nodes.find((one) => one.id === id)!.data

describe('an older workflow moved to lowercase names', () => {
  it('renames what each node is in code, and leaves its name on the canvas', () => {
    const result = toLowercaseNames(
      document([
        node('a', 'step', 'Sunny', {
          code: 'export default async function Sunny() {\n  return [1]\n}',
        }),
        node('b', 'sleep', 'wait a bit', { duration: '1 second' }),
        node('c', 'step', 'fetchOrder', {
          code: 'export default async function fetchOrder() {\n  return 1\n}',
        }),
      ]),
    )
    expect(result.renamed).toEqual([{ nodeId: 'a', name: 'Sunny', from: 'Sunny', to: 'sunny' }])
    expect(result.document.nameStyle).toBe('lowercase')
    expect(result.document.nodes.map((one) => one.name)).toEqual([
      'Sunny',
      'wait a bit',
      'fetchOrder',
    ])
    expect(code(result, 'a').code).toContain('async function sunny()')
    expect(code(result, 'c').code).toContain('async function fetchOrder()')
  })

  it('rewrites the references in settings, and only where they start at a node', () => {
    const result = toLowercaseNames(
      document([
        node('a', 'step', 'Sunny', { code: 'export default async function Sunny() {}' }),
        node('b', 'http_request', 'Send It', {
          url: 'https://example.com/{{Sunny.id}}?x={{event.payload.Sunny}}',
          headers: { 'X-Order': '{{Sunny.items[0].sku ?? "none"}} and Sunny' },
          body: '{"a": "{{a.id}}"}',
        }),
      ]),
    )
    expect(code(result, 'b')).toMatchObject({
      url: 'https://example.com/{{sunny.id}}?x={{event.payload.Sunny}}',
      headers: { 'X-Order': '{{sunny.items[0].sku ?? "none"}} and Sunny' },
      body: '{"a": "{{a.id}}"}',
    })
  })

  it('rewrites what a step reads from inputs, keeping the names its own code uses', () => {
    const result = toLowercaseNames(
      document([
        node('a', 'step', 'Sunny', { code: 'export default async function Sunny() {}' }),
        node('b', 'step', 'Say Hello', { code: 'export default async function Say_Hello() {}' }),
        node('c', 'step', 'use', {
          code: [
            'export default async function use({ inputs, env }) {',
            '  const { Sunny, Say_Hello: hello, other = 1 } = inputs',
            "  const text = 'inputs.Sunny stays in text'",
            '  // inputs.Sunny stays in a comment',
            '  return [Sunny, hello, inputs.Sunny.id, inputs?.Say_Hello, inputs["Sunny"], other]',
            '}',
          ].join('\n'),
        }),
        node('d', 'step', 'param', {
          code: 'export default async function param({ inputs: { Sunny, Say_Hello: hi } }) {\n  return [Sunny, hi]\n}',
        }),
      ]),
    )
    expect(code(result, 'c').code).toBe(
      [
        'export default async function use({ inputs, env }) {',
        '  const { sunny: Sunny, say_hello: hello, other = 1 } = inputs',
        "  const text = 'inputs.Sunny stays in text'",
        '  // inputs.Sunny stays in a comment',
        '  return [Sunny, hello, inputs.sunny.id, inputs?.say_hello, inputs["sunny"], other]',
        '}',
      ].join('\n'),
    )
    expect(code(result, 'd').code).toBe(
      'export default async function param({ inputs: { sunny: Sunny, say_hello: hi } }) {\n  return [Sunny, hi]\n}',
    )
    expect(result.unsure).toEqual([])
  })

  it('rewrites the names conditions and inline code read, and keeps an object’s keys', () => {
    const result = toLowercaseNames(
      document([
        node('a', 'step', 'Sunny', { code: 'export default async function Sunny() {}' }),
        node('b', 'branch', 'Paid?', {
          branches: [
            { label: 'yes', condition: 'Sunny.total > 0 && order.Sunny !== "Sunny"' },
            { label: 'no', condition: '' },
          ],
        }),
        node('c', 'loop', 'Each', { loopType: 'forEach', collection: 'Sunny.items', itemVar: 'i' }),
        node('d', 'step', 'last', {
          inline: true,
          code: "import { Sunny as theirs } from '#modules/x'\nconst list = [1, Sunny, 2]\nlog(theirs, Sunny)\nreturn { Sunny, total: Sunny.total, Paid: 1 }",
        }),
      ]),
    )
    expect(code(result, 'b').branches).toEqual([
      { label: 'yes', condition: 'sunny.total > 0 && order.Sunny !== "Sunny"' },
      { label: 'no', condition: '' },
    ])
    expect(code(result, 'c').collection).toBe('sunny.items')
    // The import's own name is its own: nothing in that code is the node then.
    expect(code(result, 'd').code).toContain("import { Sunny as theirs } from '#modules/x'")
  })

  it('keeps a shorthand key, and renames a list’s entry plainly', () => {
    const result = toLowercaseNames(
      document([
        node('a', 'step', 'Sunny', { code: 'export default async function Sunny() {}' }),
        node('d', 'step', 'last', {
          inline: true,
          code: 'const list = [1, Sunny, 2]\nreturn { Sunny, total: Sunny.total, list }',
        }),
      ]),
    )
    expect(code(result, 'd').code).toBe(
      'const list = [1, sunny, 2]\nreturn { Sunny: sunny, total: sunny.total, list }',
    )
  })

  it('keeps the keys a function answers under', () => {
    const result = toLowercaseNames(
      document(
        [
          node('a', 'step', 'Sunny', {
            export: true,
            code: 'export default async function Sunny() {\n  return 1\n}',
          }),
          node('b', 'step', 'Total', {
            export: true,
            exportAs: 'sum',
            code: 'export default async function Total() {\n  return 2\n}',
          }),
          node('c', 'step', 'plain', {
            export: true,
            code: 'export default async function plain() {\n  return 3\n}',
          }),
        ],
        { kind: 'script' } as Partial<ArtifactIR>,
      ),
    )
    expect(code(result, 'a').exportAs).toBe('Sunny')
    expect(code(result, 'b').exportAs).toBe('sum')
    expect(code(result, 'c').exportAs).toBeUndefined()
    expect(result.unsure).toEqual([])
  })

  it('tells two nodes apart whose names differ only by capitals', () => {
    const result = toLowercaseNames(
      document([
        node('a', 'step', 'sunny', { code: 'export default async function sunny() {}' }),
        node('b', 'step', 'Sunny', { code: 'export default async function Sunny() {}' }),
        node('c', 'http_request', 'send', { url: '{{sunny.id}}/{{Sunny.id}}' }),
      ]),
    )
    expect(result.renamed).toEqual([{ nodeId: 'b', name: 'Sunny', from: 'Sunny', to: 'sunny_2' }])
    expect(code(result, 'c').url).toBe('{{sunny.id}}/{{sunny_2.id}}')
    expect(code(result, 'b').code).toContain('function sunny_2()')
  })

  it('names what it can’t be sure of', () => {
    const result = toLowercaseNames(
      document([
        node('a', 'step', 'Sunny', { code: 'export default async function Sunny() {}' }),
        node('b', 'step', 'dynamic', {
          code: 'export default async function dynamic({ inputs }) {\n  return inputs[name]\n}',
        }),
        node('c', 'step', 'own', { inline: true, code: 'const Sunny = 1' }),
      ]),
    )
    expect(result.unsure.map((one) => one.nodeId)).toEqual(['b', 'c'])
  })

  const sunny = node('a', 'step', 'Sunny', { code: 'export default async function Sunny() {}' })
  const codeOf = (result: ReturnType<typeof toLowercaseNames>, id: string) =>
    result.document.nodes.find((one) => one.id === id)!.data.code

  it.each([
    ['a non-null read', 'inputs!.Sunny', 'inputs!.sunny'],
    ['a quoted key taken apart', 'const { "Sunny": s } = inputs', 'const { "sunny": s } = inputs'],
    [
      'a pattern with its type',
      'const { Sunny }: { Sunny: number } = inputs',
      'const { sunny: Sunny }: { sunny: number } = inputs',
    ],
    ['an expression in the code', 'const x = "{{Sunny.X}}"', 'const x = "{{sunny.X}}"'],
  ])('renames %s in a step', (_case, line, expected) => {
    const result = toLowercaseNames(
      document([
        sunny,
        node('b', 'step', 'reader', {
          code: `export default async function reader({ inputs }) {\n  ${line}\n}`,
        }),
      ]),
    )
    expect(codeOf(result, 'b')).toContain(expected)
  })

  it.each([
    ['a request body', 'return JSON.stringify({ inputs: { Sunny: 1 } })'],
    ['an object of its own', 'const cfg = { inputs: { Sunny: 1 } }'],
    ['a regular expression', 'return /inputs.Sunny/.test("x")'],
    ['a body sent in one arm of a choice', 'return x ? send({ inputs: { Sunny: 1 } }) : 0'],
    ['a body sent before a block', 'if (x) send({ inputs: { Sunny: 1 } })\n  {\n  }'],
  ])('leaves %s as it is', (_case, line) => {
    const code = `export default async function reader() {\n  ${line}\n}`
    const result = toLowercaseNames(document([sunny, node('b', 'step', 'reader', { code })]))
    expect(codeOf(result, 'b')).toBe(code)
  })

  it('renames a read inside text', () => {
    const code = 'return `hi ${Sunny.name}`'
    const result = toLowercaseNames(
      document([sunny, node('b', 'step', 'own', { inline: true, code })]),
    )
    expect(codeOf(result, 'b')).toBe('return `hi ${sunny.name}`')
  })

  it('keeps an import over several lines as it is', () => {
    const code = 'import {\n  Sunny,\n} from "./x"\nreturn Sunny'
    const result = toLowercaseNames(
      document([sunny, node('b', 'step', 'own', { inline: true, code })]),
    )
    expect(codeOf(result, 'b')).toBe(code)
  })

  it.each([
    [
      'inputs under another name',
      'step',
      { code: 'export default async function r({ inputs: i }) {\n  return i.Sunny\n}' },
    ],
    [
      'inputs handed on',
      'step',
      { code: 'export default async function r({ inputs }) {\n  return read(inputs, "Sunny")\n}' },
    ],
    [
      'a parameter with the new name',
      'step',
      { inline: true, code: 'return Sunny.items.map((sunny) => sunny + Sunny.X)' },
    ],
    [
      'a parameter with the older name',
      'step',
      { inline: true, code: 'return list.map((Sunny) => Sunny.id)' },
    ],
    ['a typeof', 'step', { inline: true, code: 'return typeof Sunny' }],
    [
      'a loop item with the new name',
      'loop',
      { loopType: 'forEach', collection: 'Sunny.items', itemVar: 'sunny' },
    ],
  ] as const)('asks for a look at %s', (_case, type, data) => {
    const result = toLowercaseNames(document([sunny, node('b', type, 'reader', { ...data })]))
    expect(result.unsure.map((one) => one.nodeId)).toEqual(['b'])
  })

  it('asks for a look at an expression that read a loop’s item under the new name', () => {
    const result = toLowercaseNames(
      document([
        node('a', 'step', 'Order', { code: 'export default async function Order() {}' }),
        node('b', 'loop', 'each', {
          loopType: 'forEach',
          collection: 'Order.items',
          itemVar: 'order',
        }),
        node('c', 'http_request', 'tell', { url: 'https://x.test/{{Order.X}}/{{order.id}}' }),
      ]),
    )
    expect(result.unsure.map((one) => one.nodeId)).toEqual(['b', 'c'])
  })

  it('asks for no look at a read of the new name that read nothing before', () => {
    const result = toLowercaseNames(
      document([
        sunny,
        node('b', 'http_request', 'tell', { url: 'https://x.test/{{sunny.id}}' }),
        node('c', 'step', 'own', { inline: true, code: 'return sunny.id' }),
      ]),
    )
    expect(result.unsure).toEqual([])
  })

  it.each([
    '(inputs as any).Sunny',
    '(inputs as { Sunny: number }).Sunny',
    '(inputs as Record<string, unknown>).Sunny',
    '(inputs as A | B).Sunny',
    '(inputs as\n    any).Sunny',
    '(inputs as any)["Sunny"]',
    'const i = inputs as any; return i.Sunny',
    'const { Sunny } = ctx.inputs as any',
    'const all = { ...inputs }; return all.Sunny',
  ])('asks for a look at a step that reads %s', (line) => {
    const result = toLowercaseNames(
      document([
        sunny,
        node('b', 'step', 'reader', {
          code: `export default async function reader({ inputs }) {\n  ${line}\n}`,
        }),
      ]),
    )
    expect(result.unsure.map((one) => one.nodeId)).toEqual(['b'])
  })

  it('asks for a look when a node takes the name a loop gives its item by default', () => {
    const result = toLowercaseNames(
      document([
        node('a', 'step', 'Item', { code: 'export default async function Item() {}' }),
        node('b', 'loop', 'each', { loopType: 'forEach', collection: 'Item.items' }),
        node('c', 'step', 'body', {
          code: 'export default async function body({ inputs }) {\n  return [inputs.Item.X, inputs.item.id]\n}',
        }),
      ]),
    )
    expect(result.unsure.map((one) => one.nodeId)).toEqual(['b', 'c'])
  })

  it('reads deeply nested patterns in the time their length takes', () => {
    const code = `export default async function r({ ${'inputs: { '.repeat(20_000)}${'} '.repeat(10_000)} }) {}`
    const started = Date.now()
    toLowercaseNames(document([sunny, node('b', 'step', 'r', { code })]))
    expect(Date.now() - started).toBeLessThan(3000)
  })

  it('asks for no look when everything was renamed', () => {
    const result = toLowercaseNames(
      document([
        sunny,
        node('b', 'step', 'reader', {
          code: 'export default async function reader({ inputs }) {\n  const { Sunny } = inputs\n  return Sunny.id + inputs.Sunny.id\n}',
        }),
        node('c', 'step', 'own', { inline: true, code: 'const x = { Sunny }\nreturn Sunny.id' }),
      ]),
    )
    expect(result.unsure).toEqual([])
  })

  it('reads a long run of names in the time its length takes', () => {
    const code = `return {${'Sunny,'.repeat(40_000)}}`
    const started = Date.now()
    toLowercaseNames(document([sunny, node('b', 'step', 'own', { inline: true, code })]))
    expect(Date.now() - started).toBeLessThan(3000)
  })

  it('leaves a workflow with lowercase names as it is', () => {
    const ir = document([node('a', 'step', 'Sunny', { code: 'x' })], { nameStyle: 'lowercase' })
    expect(toLowercaseNames(ir)).toEqual({ document: ir, renamed: [], unsure: [] })
  })

  it('gives a document a save takes, when the one before was', () => {
    const before = document([
      node('a', 'step', 'Sunny', {
        code: 'export default async function Sunny() {\n  return { id: 1 }\n}',
      }),
      node('b', 'step', 'Say Hello', {
        code: 'export default async function Say_Hello({ inputs }) {\n  return inputs.Sunny.id\n}',
      }),
      node('c', 'branch', 'Paid?', {
        branches: [
          { label: 'yes', condition: 'Say_Hello > 0' },
          { label: 'no', condition: '' },
        ],
      }),
    ])
    const problems = (document: typeof before) => {
      const modules = normalizeStepModules(document)
      return [...stepModuleProblems(modules), ...generatedCodeProblems(modules)]
    }
    expect(problems(before)).toEqual([])
    expect(problems(toLowercaseNames(before).document)).toEqual([])
  })
})
