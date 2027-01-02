import { describe, expect, it } from 'vitest'
import { fromLocalFiles, toLocalFiles, unwrapInlineCode, wrapInlineCode } from '../index.js'
import type { ArtifactIR } from '../types.js'

const HELPERS = '@awaitstep/cli'

describe('an inline step’s code as a file', () => {
  it.each([
    ['lines with a return', 'const total = orders.length\nreturn { total }'],
    ['imports above the lines', "import { sum } from '#modules/sums'\n\nreturn sum(orders)\n"],
    [
      'an import over several lines',
      "import {\n  a,\n  b,\n} from '#modules/ab'\nimport './setup'\nlet n = a + b",
    ],
    ['an import further down', "const a = 1\nimport { b } from './b'\nreturn a + b"],
    ['lines already indented', '  const a = 1\n  return a'],
    ['lines indented with tabs', '\tconst a = 1\n\treturn a'],
    ['text over several lines', 'const text = `one\ntwo\n  three`\nreturn text'],
    ['blank lines and spaces', 'const a = 1\n\n   \nreturn a\n\n'],
    ['a comment first', '// totals\nreturn 1'],
    ['nothing', ''],
    ['code that is itself wrapped', wrapInlineCode('return 1', HELPERS)],
  ])('gives back exactly the code it wrapped: %s', (_, code) => {
    expect(unwrapInlineCode(wrapInlineCode(code, HELPERS))).toBe(code)
  })

  it('puts the lines in a function the file exports, with the imports above it', () => {
    const text = wrapInlineCode("import { sum } from '#modules/sums'\nreturn sum(orders)", HELPERS)
    expect(text.split('\n').filter((line) => !line.startsWith('//'))).toEqual([
      "import { inline } from '@awaitstep/cli'",
      "import { sum } from '#modules/sums'",
      '',
      'export default inline(async () => {',
      '  return sum(orders)',
      '})',
      '',
    ])
  })

  it.each([
    [
      'reformatted, without the comment',
      'import { inline } from "@awaitstep/cli";\nimport { sum } from "#modules/sums";\nexport default inline(async () => {\n    return sum(orders);\n});\n',
      'import { sum } from "#modules/sums";\n  return sum(orders);',
    ],
    [
      'not async, indented with tabs',
      'export default inline(() => {\n\tlet n = 1\n\n\tn += 1\n})',
      'let n = 1\n\nn += 1',
    ],
    [
      'a comment of their own above the function',
      `${wrapInlineCode("import { a } from './a'\nreturn a", HELPERS).replace('export default', '// Mine.\nexport default')}`,
      "import { a } from './a'\n// Mine.\nreturn a",
    ],
  ])('reads a file someone wrote by hand: %s', (_, text, code) => {
    expect(unwrapInlineCode(text)).toBe(code)
  })

  it.each([
    ['plain lines', 'const a = 1\nreturn a'],
    ['a function of its own', 'export default async function run() {\n  return 1\n}'],
    ['code above the function', 'const a = 1\nexport default inline(async () => {\n  return a\n})'],
    ['a function that is never closed', 'export default inline(async () => {\n  return 1'],
  ])('leaves a file alone that holds no such function: %s', (_, text) => {
    expect(unwrapInlineCode(text)).toBe(text)
  })
})

describe('a document with inline steps as local files', () => {
  const step = (id: string, code: string, inline: boolean) => ({
    id,
    type: 'step',
    name: id,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data: { code, ...(inline && { inline }) },
  })
  const ir = {
    irVersion: 4,
    metadata: { name: 'Inline', version: 1, createdAt: 'a', updatedAt: 'b' },
    entryNodeId: 'a',
    nodes: [
      step('a', 'export default async function a() { return 1 }', false),
      step('b', "import { sum } from '#modules/sums'\nreturn sum(a)", true),
    ],
    edges: [{ id: 'e', source: 'a', target: 'b' }],
  } as unknown as ArtifactIR

  it('wraps only the inline step’s code, and reads the document back unchanged', () => {
    const files = toLocalFiles(ir, { inlineHelpers: HELPERS })
    expect(files.sources['steps/a.ts']).toBe('export default async function a() { return 1 }')
    expect(files.sources['steps/b.ts']).toContain('export default inline(async () => {')
    const back = fromLocalFiles(files)
    expect(back.ok && back.value).toEqual(ir)
  })

  it('writes the lines as they are when no helper module is named', () => {
    expect(toLocalFiles(ir).sources['steps/b.ts']).toBe(ir.nodes[1]!.data.code)
  })

  it('takes a step that is not inline as its file is, function and all', () => {
    const files = toLocalFiles(ir, { inlineHelpers: HELPERS })
    const wrapped = files.sources['steps/b.ts']!
    const back = fromLocalFiles({
      ...files,
      graph: {
        ...files.graph,
        nodes: files.graph.nodes.map((node) => ({ ...node, inputs: {} })),
      },
    })
    expect(back.ok && back.value.nodes[1]!.data.code).toBe(wrapped)
  })
})
