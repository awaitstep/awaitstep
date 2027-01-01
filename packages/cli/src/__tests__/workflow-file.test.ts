import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ArtifactIR, LocalGraph } from '@awaitstep/ir'
import { pulledFiles } from '../workflow-dir.js'
import { edgeIdsOf, readWorkflowFile, workflowFileText } from '../workflow-file.js'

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

/** Order of keys, nodes and connections aside: what the file has to keep. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, one]) => [name, sorted(one)]),
  )
}
const byId = <T extends { id: string }>(items: T[]) =>
  [...items].sort((a, b) => (a.id < b.id ? -1 : 1))
const comparable = (graph: LocalGraph) =>
  sorted({ ...graph, nodes: byId(graph.nodes), edges: byId(graph.edges) })

const graphOf = (ir: unknown) => pulledFiles(ir as ArtifactIR).graph

describe('workflow.ts', () => {
  it('has examples to go by', () => {
    expect(examples.length).toBeGreaterThan(9)
  })

  it.each(examples)('keeps %s whole: every node, input and connection', (_path, ir) => {
    const graph = graphOf(ir)
    const read = readWorkflowFile(workflowFileText(graph), edgeIdsOf(graph))
    expect(read).toMatchObject({ ok: true })
    if (read.ok) expect(comparable(read.value.graph)).toEqual(comparable(graph))
  })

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
    const read = readWorkflowFile(workflowFileText(clash), edgeIdsOf(clash))
    expect(read.ok && comparable(read.value.graph)).toEqual(comparable(clash))
  })
})
