import { describe, expect, it } from 'vitest'
import { resolveStepNode } from '@awaitstep/codegen'
import type { ScriptIR, WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { generateScriptBundle, generateWorkflowBundle } from '../../codegen/generate.js'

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

const nodes = [
  node('charge', 'step', 'Charge', { code: 'return { charged: 42 };' }),
  node('tidy', 'step', 'Tidy', { code: 'const tidied = Charge.charged + 1;', inline: true }),
  node('ping', 'http_request', 'Ping', { url: 'https://a.example', method: 'GET', durable: false }),
  node('ship', 'step', 'Ship', { code: 'return 1;' }),
]
const edges = [
  { id: 'e1', source: 'charge', target: 'tidy' },
  { id: 'e2', source: 'tidy', target: 'ping' },
  { id: 'e3', source: 'ping', target: 'ship' },
]
const metadata = { name: 'Orders', version: 1, createdAt: '', updatedAt: '' }
const workflow: WorkflowIR = { metadata, entryNodeId: 'charge', nodes, edges }

describe('inline nodes in a generated workflow', () => {
  const bundle = generateWorkflowBundle(workflow)
  const entry = bundle.files.map((f) => f.source).join('\n')

  it('puts an inline step’s code between its marks, in the run’s own scope', () => {
    expect(entry).toContain(
      [
        'flow.mark("Tidy (tidy)", "start");',
        'const tidied = Charge.charged + 1;',
        'flow.mark("Tidy (tidy)", "end");',
      ]
        .map((line) => `    ${line}`)
        .join('\n'),
    )
  })

  it('makes a plain request as the inline node it is', () => {
    expect(entry).toContain('await flow.inline("Ping (ping)", () => flow.http({')
  })

  it('lists them in the manifest as inline, under the label their run reports', () => {
    const kinds = bundle.manifest!.steps.map((s) => [s.nodeId, s.kind, s.stepName])
    expect(kinds).toEqual([
      ['charge', 'do', 'Charge (charge)'],
      ['tidy', 'inline', 'Tidy (tidy)'],
      ['ping', 'inline', 'Ping (ping)'],
      ['ship', 'do', 'Ship (ship)'],
    ])
    expect(resolveStepNode(bundle.manifest!, 'Tidy (tidy)')).toBe('tidy')
  })
})

describe('inline nodes in a generated function', () => {
  it('report nothing: a function has no steps of its own to show', () => {
    const script: ScriptIR = { kind: 'script', metadata, entryNodeId: 'tidy', nodes: nodes.slice(1, 3), edges: [edges[1]!] } as unknown as ScriptIR // prettier-ignore
    // The graph's own module: the runtime's source, bundled beside it, names both calls.
    const source = generateScriptBundle(script).files.find((f) => f.path === 'awaitstep/function.ts')!.source // prettier-ignore
    expect(source).toContain('const tidied = Charge.charged + 1;')
    expect(source).toContain('await flow.http({ url: "https://a.example" });')
    expect(source).not.toContain('flow.mark(')
    expect(source).not.toContain('flow.inline(')
  })
})

// A run's step finds its node through the manifest: a node inside a branch or a loop reports as any other.
describe('nodes inside a branch or a loop', () => {
  const check = node('check', 'step', 'Check', { code: 'return { ok: true };' })
  const branched = generateWorkflowBundle({
    metadata,
    entryNodeId: 'check',
    nodes: [
      check,
      node('gate', 'branch', 'Gate', {
        branches: [
          { label: 'yes', condition: 'check.ok' },
          { label: 'no', condition: '' },
        ],
      }),
      node('tidy', 'step', 'Tidy', { code: 'const tidied = 1;', inline: true }),
      node('nap', 'sleep', 'Nap', { duration: '10 seconds' }),
      node('ping', 'http_request', 'Ping', {
        url: 'https://a.example',
        method: 'GET',
        durable: false,
      }),
      node('fetch', 'http_request', 'Fetch', { url: 'https://b.example', method: 'GET', durable: true }), // prettier-ignore
    ],
    edges: [
      { id: 'e1', source: 'check', target: 'gate' },
      { id: 'e2', source: 'gate', target: 'tidy', label: 'yes' },
      { id: 'e3', source: 'tidy', target: 'nap' },
      { id: 'e4', source: 'gate', target: 'ping', label: 'no' },
      { id: 'e5', source: 'ping', target: 'fetch' },
    ],
  }).manifest!
  const looped = generateWorkflowBundle({
    metadata,
    entryNodeId: 'check',
    nodes: [
      check,
      node('each', 'loop', 'Each', { loopType: 'forEach', collection: '[1, 2]', itemVar: 'item' }),
      node('note', 'step', 'Note', { code: 'const noted = item;', inline: true }),
      node('rest', 'sleep', 'Rest', { duration: '1 second' }),
    ],
    edges: [
      { id: 'e1', source: 'check', target: 'each' },
      { id: 'e2', source: 'each', target: 'note', label: 'body' },
      { id: 'e3', source: 'note', target: 'rest' },
    ],
  }).manifest!

  it.each([
    ['an inline step in a branch', branched, 'tidy', 'inline', 'Tidy (tidy)', 'Tidy (tidy)'],
    ['a sleep in a branch', branched, 'nap', 'sleep', 'Nap (nap)', 'Nap (nap)'],
    ['a plain request in a branch', branched, 'ping', 'inline', 'Ping (ping)', 'Ping (ping)'],
    ['a durable request in a branch', branched, 'fetch', 'do', 'Fetch (fetch)', 'Fetch (fetch)'],
    ['an inline step in a loop', looped, 'note', 'inline', 'Note (note)', 'Note (note)'],
    ['a sleep in a loop, named per iteration', looped, 'rest', 'sleep', 'Rest (rest)', 'Rest (rest) [1]'], // prettier-ignore
  ])('gives %s a manifest entry its steps resolve to', (_, manifest, id, kind, stepName, said) => {
    expect(manifest.steps.find((s) => s.nodeId === id)).toMatchObject({ kind, stepName })
    expect(resolveStepNode(manifest, said)).toBe(id)
  })

  it('lists each node once', () => {
    for (const manifest of [branched, looped]) {
      const ids = manifest.steps.map((s) => s.nodeId)
      expect(new Set(ids).size).toBe(ids.length)
    }
  })
})
