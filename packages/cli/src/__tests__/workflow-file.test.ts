import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ArtifactIR, LocalGraph } from '@awaitstep/ir'
import { pulledFiles } from '../workflow-dir.js'
import {
  edgeIdsOf,
  readWorkflowFile,
  withNodeSettings,
  workflowFileText,
} from '../workflow-file.js'

const REPO = join(import.meta.dirname, '../../../..')
const EXAMPLE_DIRS = [
  'skills/awaitstep-workflows/references/examples',
  'skills/awaitstep-functions/references/examples',
  'packages/ir/src/__tests__/fixtures',
  'packages/provider-cloudflare/src/__tests__/codegen/fixtures',
]
const examples = EXAMPLE_DIRS.flatMap((dir) =>
  readdirSync(join(REPO, dir))
    .filter((name) => name.endsWith('.json'))
    .map(
      (name) =>
        [`${dir}/${name}`, JSON.parse(readFileSync(join(REPO, dir, name), 'utf8'))] as const,
    )
    .filter(([, ir]) => Array.isArray(ir.nodes) && Array.isArray(ir.edges) && ir.metadata),
)

/** Order of keys aside: what the file and the layout beside it have to keep. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, one]) => [name, sorted(one)]),
  )
}
const comparable = (graph: LocalGraph) => sorted(graph)
const orderOf = (graph: LocalGraph) => graph.nodes.map((node) => node.id)

const graphOf = (ir: unknown) => pulledFiles(ir as ArtifactIR).graph

describe('workflow.ts', () => {
  it('has examples to go by', () => {
    expect(examples.length).toBeGreaterThan(9)
  })

  it.each(examples)(
    'keeps %s whole: every node, input and connection, in their order',
    (_path, ir) => {
      const graph = graphOf(ir)
      const read = readWorkflowFile(workflowFileText(graph), edgeIdsOf(graph), orderOf(graph))
      expect(read).toMatchObject({ ok: true })
      if (read.ok) expect(comparable(read.value.graph)).toEqual(comparable(graph))
    },
  )

  const FILE = `import { defineWorkflow, branch, step, sleep, end, node } from '@awaitstep/cli'

export default defineWorkflow({
  name: 'Order follow-up',
  flow: [
    step('fetch_order', { name: 'Fetch order', code: './steps/fetch-order.ts' }),
    branch('paid', { name: 'Paid?', branches: [{ label: 'yes', condition: 'fetch_order.paid' }, { label: 'no', condition: '' }] }, {
      yes: [node('slack', 'tell', { name: 'Tell the team', version: '1.2.0', channel: '#orders' })],
      no: [sleep('nap', { name: 'Wait a day', duration: '1 day' }), end()],
    }),
    step('close', { name: 'Close', code: './steps/close.ts' }),
  ],
})
`

  it('reads a file a person wrote: nodes, inputs, code paths and the connections the order gives', () => {
    const read = readWorkflowFile(FILE)
    expect(read).toMatchObject({ ok: true })
    if (!read.ok) return
    const { graph } = read.value
    expect(graph.entry).toBe('fetch_order')
    expect(graph.nodes.map((one) => [one.id, one.type, one.version, one.code])).toEqual([
      ['fetch_order', 'step', '1.0.0', 'steps/fetch-order.ts'],
      ['paid', 'branch', '1.0.0', undefined],
      ['tell', 'slack', '1.2.0', undefined],
      ['nap', 'sleep', '1.0.0', undefined],
      ['close', 'step', '1.0.0', 'steps/close.ts'],
    ])
    expect(graph.nodes[2]!.inputs).toEqual({ channel: '#orders' })
    expect(graph.edges.map((edge) => [edge.from, edge.to, edge.label])).toEqual([
      ['fetch_order', 'paid', undefined],
      ['paid', 'tell', 'yes'],
      ['paid', 'nap', 'no'],
      // The path that ends with end() does not go on to Close.
      ['tell', 'close', undefined],
    ])
  })

  it('keeps the id a connection already has, and names a new one after its nodes', () => {
    const read = readWorkflowFile(FILE, { 'fetch_order → paid': 'e1', 'paid → tell (yes)': 'e7' })
    expect(read.ok && read.value.graph.edges.map((edge) => edge.id)).toEqual([
      'e1',
      'e7',
      'paid-nap',
      'tell-close',
    ])
  })

  it.each([
    ['code that would have to run', FILE.replace("'Fetch order'", 'process.env.NAME'), 6],
    ['a statement of its own', FILE.replace('export default', 'const x = 1\nexport default'), 3],
    ['another import', `import fs from 'node:fs'\n${FILE}`, 1],
    ['two nodes with one id', FILE.replace("'close'", "'nap'"), 11],
    ['a node with no name', FILE.replace("name: 'Close', ", ''), 11],
    ['a helper that doesn’t exist', FILE.replace('sleep(', 'nap('), 9],
    ['text that isn’t TypeScript', FILE.replace('flow: [', 'flow: [[['), 13],
  ])('refuses %s, with the line', (_name, text, line) => {
    const read = readWorkflowFile(text)
    expect(read.ok).toBe(false)
    if (!read.ok) expect(read.problems[0]!.line).toBe(line)
  })

  it('keeps an input named like one of a node’s own settings', () => {
    const graph = graphOf(examples[0]![1])
    const clash = {
      ...graph,
      nodes: graph.nodes.map((one, index) =>
        index === 0 ? { ...one, inputs: { ...one.inputs, name: 'an input', code: 'x' } } : one,
      ),
    }
    const read = readWorkflowFile(workflowFileText(clash), edgeIdsOf(clash), orderOf(clash))
    expect(read.ok && comparable(read.value.graph)).toEqual(comparable(clash))
  })

  describe('a step’s code as an import', () => {
    const IMPORTED = FILE.replace(
      '\n\nexport default',
      "\nimport fetchOrder from './steps/fetch-order'\nimport close from './steps/close.ts'\n\nexport default",
    )
      .replace("code: './steps/fetch-order.ts'", 'code: fetchOrder')
      .replace("code: './steps/close.ts'", 'code: close')

    it('reads the file the imported name stands for, with or without .ts, as the same workflow', () => {
      const read = readWorkflowFile(IMPORTED)
      const plain = readWorkflowFile(FILE)
      expect(read.ok && plain.ok && read.value.graph).toEqual(plain.ok && plain.value.graph)
      expect(read.ok && read.value.imported).toEqual({ fetch_order: 'fetchOrder', close: 'close' })
    })

    it.each([
      ['a name that isn’t imported', IMPORTED.replace('code: close', 'code: charge'), 13],
      [
        'an import that leads out of the folder',
        IMPORTED.replace("'./steps/close.ts'", "'./../close.ts'"),
        3,
      ],
      ['an import of a package', IMPORTED.replace("'./steps/close.ts'", "'left-pad'"), 3],
      ['a named import of a step', IMPORTED.replace('import close', 'import { close }'), 3],
      ['an imported name where a value goes', IMPORTED.replace("name: 'Close'", 'name: close'), 13],
    ])('refuses %s, with the line', (_name, text, line) => {
      const read = readWorkflowFile(text)
      expect(read.ok).toBe(false)
      if (!read.ok) expect(read.problems[0]!.line).toBe(line)
    })

    it('writes each step’s module as an import named after its file, and lines of inline code as a path', () => {
      const step = (id: string, code: string, inputs: Record<string, unknown> = {}) => ({
        id,
        type: 'step',
        name: id,
        version: '1.0.0',
        provider: 'cloudflare',
        code,
        inputs,
      })
      const graph = {
        name: 'Names',
        irVersion: 4,
        nameStyle: 'lowercase',
        entry: 'a',
        nodes: [
          step('a', 'steps/charge-order.ts'),
          step('b', 'steps/step.ts'),
          step('c', 'steps/2fa.ts'),
          step('d', 'other/charge-order.ts'),
          step('e', 'steps/add-total.ts', { inline: true }),
        ],
        edges: ['a', 'b', 'c', 'd'].map((from, index) => ({
          id: `e${index}`,
          from,
          to: 'bcde'[index]!,
        })),
      } as unknown as LocalGraph
      const text = workflowFileText(graph)
      expect(text).toContain("import chargeOrder from './steps/charge-order'")
      expect(text).toContain("import stepStep from './steps/step'")
      expect(text).toContain("import step2fa from './steps/2fa'")
      expect(text).toContain("import chargeOrder2 from './other/charge-order'")
      expect(text).toContain("code: './steps/add-total.ts'")
      const read = readWorkflowFile(text, edgeIdsOf(graph), orderOf(graph))
      expect(read.ok && comparable(read.value.graph)).toEqual(comparable(graph))
    })

    it('keeps the import when a node’s settings are replaced', () => {
      const text = withNodeSettings(IMPORTED, 'close', { name: 'Close it', inputs: {} })
      expect(text).toContain("step('close', {\n      name: 'Close it',\n      code: close,\n    })")
      expect(text).toContain("import close from './steps/close.ts'")
    })
  })

  it('lists nodes as the workflow did before, not as they run, with a new node last', () => {
    // Generated code names two nodes called "Get" by which is listed first.
    const read = readWorkflowFile(FILE, {}, ['close', 'gone', 'fetch_order'])
    expect(read.ok && read.value.graph.nodes.map((node) => node.id)).toEqual([
      'close',
      'fetch_order',
      'paid',
      'tell',
      'nap',
    ])
  })

  it('lets nothing under inputs.$node replace the node’s id, type, code or inputs', () => {
    const text = FILE.replace(
      "code: './steps/close.ts'",
      "code: './steps/close.ts', inputs: { $node: { id: 'other', type: 'sleep', code: 'x.ts', data: {}, note: 'kept' } }",
    )
    const read = readWorkflowFile(text)
    expect(read.ok && read.value.graph.nodes.find((node) => node.id === 'close')).toMatchObject({
      id: 'close',
      type: 'step',
      code: 'steps/close.ts',
      note: 'kept',
    })
    expect(read.ok && read.value.graph.nodes.some((node) => node.id === 'other')).toBe(false)
  })

  it.each([
    ['{ then: 5 }', '“then” must be the name of a path, null or false'],
    ["{ join: 'no' }", '“join” must be true or false'],
  ])('says so when a path option is written as %s', (options, message) => {
    const read = readWorkflowFile(
      FILE.replace('    }),\n    step(', `    }, ${options}),\n    step(`),
    )
    expect(read).toMatchObject({ ok: false, problems: [{ message }] })
  })

  it('writes paths nested many levels deep without the work doubling at each level', () => {
    const levels = 40
    const nodes = Array.from({ length: levels }, (_, index) => ({
      id: `b${index}`,
      type: 'branch',
      name: `Level ${index}`,
      version: '1.0.0',
      provider: 'cloudflare',
      inputs: { branches: [{ label: 'else', condition: '' }] },
    }))
    const graph = {
      name: 'Deep',
      irVersion: 4,
      nameStyle: 'lowercase',
      entry: 'b0',
      nodes: [
        ...nodes,
        {
          id: 'end',
          type: 'sleep',
          name: 'Rest',
          version: '1.0.0',
          provider: 'cloudflare',
          inputs: { duration: '1 second' },
        },
      ],
      edges: nodes.map((node, index) => ({
        id: `e${index}`,
        from: node.id,
        to: index + 1 < levels ? `b${index + 1}` : 'end',
        label: 'else',
      })),
    } as unknown as LocalGraph
    const read = readWorkflowFile(workflowFileText(graph), edgeIdsOf(graph), orderOf(graph))
    expect(read.ok && comparable(read.value.graph)).toEqual(comparable(graph))
  })
})
