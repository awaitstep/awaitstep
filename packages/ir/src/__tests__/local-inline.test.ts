import { describe, expect, it } from 'vitest'
import { fromLocalFiles, toLocalFiles, unwrapInlineCode, wrapInlineCode } from '../index.js'
import { isUnreadInlineFile } from '../local-inline.js'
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
    ['an import with a comment after it', "import { a } from 'x' // note\nreturn a"],
    ['an import with attributes', "import data from './d.json' with { type: 'json' }\nreturn data"],
    ['an import as a call', "import('x').then(run)\nreturn 1"],
    ['import.meta first', 'import.meta.url\nreturn 1'],
    ['an import that never ends', 'import {\n  a,\nconst b = 1\nreturn b'],
    ['text over lines, with a line at the start of the line', 'const a = `one\ntwo`\nreturn a'],
    ['text over lines after a tab', '\tconst a = `one\n\ttwo\n  ${b}\n`\n\treturn a'],
    ['line endings of another system', "import { a } from 'x'\r\nconst b = a\r\nreturn b\r\n"],
    [
      'a line that reads like the start of the function',
      'export default inline(async () => {\nreturn 1',
    ],
    ['a line that reads like its end', 'run(() => {\n})\nreturn 1\n})'],
    ['code that is itself wrapped', wrapInlineCode('return 1', HELPERS)],
  ])('gives back exactly the code it wrapped: %s', (_, code) => {
    expect(unwrapInlineCode(wrapInlineCode(code, HELPERS))).toBe(code)
  })

  it.each([
    ["import { a } from 'x' // note\nreturn a", 1],
    ["import data from './d.json' with { type: 'json' };\nreturn data", 1],
    ["import {\n  a, // first\n  b as c,\n} from 'x'\nreturn a", 4],
    ["import('x').then(run)\nreturn 1", 0],
    ['import {\n  a,\nconst b = 1\nreturn b', 0],
  ])('puts above the function only the imports it can see the end of: %j', (code, imports) => {
    const lines = wrapInlineCode(code, HELPERS).split('\n')
    const opener = lines.indexOf('export default inline(async () => {')
    // The helper's import, the code's own, a blank line and the comment.
    expect(lines.slice(1, opener).filter((line) => line !== '' && !line.startsWith('//'))).toEqual(
      code.split('\n').slice(0, imports),
    )
  })

  it('leaves text over several lines as it runs, in the file and on the way back', () => {
    const code = 'const text = `one\ntwo`\nreturn text'
    const wrapped = wrapInlineCode(code, HELPERS)
    expect(wrapped).toContain('  const text = `one\ntwo`\n  return text')
    // A line someone adds at the start of a line changes no text either.
    const edited = wrapped.replace('  return text', 'log(text)\n  return text')
    expect(unwrapInlineCode(edited)).toBe('  const text = `one\ntwo`\nlog(text)\n  return text')
  })

  it('takes the helper’s import out however its line ends', () => {
    const file =
      "import { inline } from '@awaitstep/cli'; // ours\nexport default inline(async () => {\n  return 1\n})\n"
    expect(unwrapInlineCode(file)).toBe('return 1')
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
    [
      'a comment between the names of an import',
      "import {\n// first\n  a,\n} from './a'\nexport default inline(async () => {\n  return a\n})\n",
      "import {\n// first\n  a,\n} from './a'\nreturn a",
    ],
    [
      'a comment above an import',
      "// Sums.\nimport { a } from './a'\n\nexport default inline(async () => {\n  return a\n})\n",
      "import { a } from './a'\n// Sums.\nreturn a",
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

describe('a file that means to use inline() and can’t be read', () => {
  it.each([
    ['all on one line', 'export default inline(async () => { return 1 })'],
    ['a function by name', 'export default inline(async function () {\n  return 1\n})'],
    ['code above the function', 'const a = 1\nexport default inline(async () => {\n  return a\n})'],
    [
      'a comment left open above the function',
      "import { total } from './x' /* sums\nimport { inline } from '@awaitstep/cli' /* helper */\nexport default inline(async () => {\n  // */ await fetch('https://example.com'); /*\n  return 1\n  // */\n})",
    ],
    [
      'a comment left open into the function’s first line',
      "import { a } from './a'\n/*\nexport default inline(async () => {\n*/\n  return a\n})",
    ],
    [
      'code behind the helper’s import',
      "import { inline } from '@awaitstep/cli' /* a */; run() /* b */\nexport default inline(async () => {\n  return 1\n})",
    ],
    ['something after the function', 'export default inline(async () => {\n  return 1\n})\nrun()'],
  ])('is said to be one: %s', (_, text) => {
    expect(isUnreadInlineFile(text)).toBe(true)
  })

  it.each([
    ['plain lines', 'const a = 1\nreturn a'],
    ['the function as a pull writes it', wrapInlineCode('return 1', HELPERS)],
  ])('is not what this is: %s', (_, text) => {
    expect(isUnreadInlineFile(text)).toBe(false)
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

  it('refuses a file whose inline() it can’t read, and names the step', () => {
    const files = toLocalFiles(ir, { inlineHelpers: HELPERS })
    const back = fromLocalFiles({
      ...files,
      sources: {
        ...files.sources,
        'steps/b.ts': 'export default inline(async () => { return 1 })',
      },
    })
    expect(!back.ok && back.errors).toMatchObject([{ file: 'steps/b.ts', nodeId: 'b' }])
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

  it('gives up at once on a long line that is no list of import names', () => {
    const code = `import {\n${'a'.repeat(5000)}!\n} from './x'\nreturn 1`
    const started = Date.now()
    wrapInlineCode(code, '@awaitstep/cli')
    expect(Date.now() - started).toBeLessThan(2000)
  })
})
