import { describe, it, expect } from 'vitest'
import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { workflowSource } from './bundle-source.js'
import { buildOutputConsumption } from '@awaitstep/codegen'
import { generateWorkflowBundle } from '../../codegen/generate.js'

function node(
  id: string,
  type: string,
  data: Record<string, unknown> = {},
  extra: Partial<WorkflowNode> = {},
): WorkflowNode {
  return {
    id,
    type,
    name: `Node ${id}`,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data,
    ...extra,
  }
}

function ir(nodes: WorkflowNode[], edges: WorkflowIR['edges']): WorkflowIR {
  return {
    metadata: { name: 'LeanDemo', version: 1, createdAt: '', updatedAt: '' },
    entryNodeId: nodes[0]!.id,
    nodes,
    edges,
  }
}

describe('buildOutputConsumption', () => {
  const demo = ir(
    [
      node('a', 'step', { code: 'return 1;' }),
      node('b', 'step', { code: 'return Node_a + 1;' }),
      node('keep', 'step', { code: 'return secret();' }, { name: 'EXPORT_Keep' }),
    ],
    [
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'e2', source: 'b', target: 'keep' },
    ],
  )
  const consumption = buildOutputConsumption(demo, (id) => `Node_${id}`)

  it('sees whole-word references in other nodes data', () => {
    expect(consumption.isConsumed('a')).toBe(true)
    expect(consumption.isConsumed('b')).toBe(false)
  })

  it('does not take a wait naming its path’s first node for a read of that node', () => {
    const wait = ir(
      [
        node('w', 'wait_for_event', {
          eventType: 'go',
          timeout: '1 hour',
          onTimeoutNode: 'Node_t',
        }),
        node('t', 'step', { code: 'return 1;' }),
      ],
      [{ id: 'e1', source: 'w', target: 't', label: 'onTimeout' }],
    )
    expect(buildOutputConsumption(wait, (id) => `Node_${id}`).isConsumed('t')).toBe(false)
  })

  it('always keeps EXPORT_-marked nodes', () => {
    expect(consumption.isConsumed('keep')).toBe(true)
  })

  it('counts a module that reads `inputs` whole as consuming its upstream', () => {
    const whole = ir(
      [
        node('a', 'step', { code: 'return 1;' }),
        node('b', 'step', { code: 'console.log(inputs);' }),
      ],
      [{ id: 'e1', source: 'a', target: 'b' }],
    )
    expect(buildOutputConsumption(whole, (id) => `Node_${id}`).isConsumed('a')).toBe(true)
  })
})

describe('values nothing reads in generated workflows', () => {
  it('stores a step a whole-inputs reader receives', () => {
    const demo = ir(
      [
        node('producer', 'step', { code: 'return 1;' }),
        node('gap', 'sleep', { duration: '1 minute' }),
        node('reader', 'step', { code: 'console.log(inputs);' }),
      ],
      [
        { id: 'e1', source: 'producer', target: 'gap' },
        { id: 'e2', source: 'gap', target: 'reader' },
      ],
    )
    const code = workflowSource(generateWorkflowBundle(demo))
    expect(code).toMatch(/const Node_producer = await flow\.step\("Node producer \(producer\)"/)
  })

  it('a step nothing reads gets no const but still returns its value; a read one is declared', () => {
    const demo = ir(
      [
        node('used', 'step', { code: 'return 1;' }),
        node('gap', 'sleep', { duration: '1 minute' }),
        node('unused', 'step', { code: 'return 2;' }),
        node('reader', 'http_request', {
          url: 'https://api.example.com/items/${Node_used}',
          method: 'GET',
        }),
      ],
      [
        { id: 'e1', source: 'used', target: 'gap' },
        { id: 'e2', source: 'gap', target: 'unused' },
        { id: 'e3', source: 'unused', target: 'reader' },
      ],
    )
    const entry = workflowSource(generateWorkflowBundle(demo))
    // Referenced through an http url expression → stored.
    expect(entry).toContain('const Node_used = await flow.step("Node used (used)"')
    // Unreferenced → no const, but the step returns the value, so the run shows it.
    expect(entry).not.toContain('const Node_unused')
    expect(entry).toMatch(
      /await flow\.step\("Node unused \(unused\)", \{ retries: [^\n]*\}, \(ctx\) =>\s+\$Node_unused\(/,
    )
  })

  it('an EXPORT_-named step keeps its stored return even when unreferenced', () => {
    const demo = ir([node('out', 'step', { code: 'return 42;' }, { name: 'EXPORT_Result' })], [])
    const entry = workflowSource(generateWorkflowBundle(demo))
    expect(entry).toContain('const Result = await flow.step("EXPORT_Result (out)"')
  })

  const branchOf = (arm: WorkflowNode[], armEdges: WorkflowIR['edges']) =>
    ir(
      [
        node('gate', 'branch', {
          branches: [
            { label: 'yes', condition: 'event.payload.ok' },
            { label: 'no', condition: '' },
          ],
        }),
        ...arm,
        node('other', 'step', { code: 'return 0;' }),
      ],
      [
        { id: 'g1', source: 'gate', target: arm[0]!.id, label: 'yes' },
        { id: 'g2', source: 'gate', target: 'other', label: 'no' },
        ...armEdges,
      ],
    )
  const fanOf = (after?: WorkflowNode) =>
    ir(
      [
        node('fan', 'parallel', {}),
        node('pa', 'step', { code: 'return 1;' }),
        node('pb', 'step', { code: 'return 2;' }),
        ...(after ? [after] : []),
      ],
      [
        { id: 'e1', source: 'fan', target: 'pa' },
        { id: 'e2', source: 'fan', target: 'pb' },
        ...(after ? [{ id: 'e3', source: 'fan', target: after.id, label: 'then' }] : []),
      ],
    )
  const call = (wait: boolean) => node('call', 'sub_workflow', { workflowId: 'child', waitForCompletion: wait }) // prettier-ignore

  it.each<[string, WorkflowIR, string[], string[]]>([
    [
      'a step in a branch’s path that nothing reads',
      branchOf([node('a', 'step', { code: 'return 1;' })], []),
      ['await flow.step("Node a (a)"'],
      ['const Node_a =', 'const Node_other ='],
    ],
    [
      'a step in a branch’s path that the next step reads',
      branchOf(
        [
          node('a', 'step', { code: 'return 1;' }),
          node('b', 'step', { code: 'return Node_a + 1;' }),
        ],
        [{ id: 'a1', source: 'a', target: 'b' }],
      ),
      ['const Node_a = await flow.step("Node a (a)"'],
      ['const Node_b ='],
    ],
    [
      'a parallel nothing reads: neither it nor its paths’ last values',
      fanOf(),
      ['await flow.block("Node fan (fan)", async () => {', 'await Promise.allSettled(['],
      [
        'const Node_fan =',
        'const Node_pa =',
        'const Node_pb =',
        'return Node_pa',
        'return await Promise.allSettled',
      ],
    ],
    [
      'a parallel a later step reads: it and its paths’ last values',
      fanOf(node('after', 'step', { code: 'return Node_fan.length;' })),
      ['const Node_fan = await flow.block(', 'const Node_pa = await', 'return Node_pa;'],
      [],
    ],
    [
      'a Call Workflow that does not wait, nothing reading it',
      ir([call(false)], []),
      ['await flow.step("Node call (call)--create", () => flow.startWorkflow('],
      ['const Node_call', '__instance', '{ await flow.startWorkflow('],
    ],
    [
      'a Call Workflow that does not wait, read later',
      ir([call(false), node('after', 'step', { code: 'return Node_call.instanceId;' })], [{ id: 'e1', source: 'call', target: 'after' }]), // prettier-ignore
      ['const Node_call = await flow.step("Node call (call)--create"'],
      ['__instance'],
    ],
    [
      'a Call Workflow that waits, nothing reading its result',
      ir([call(true)], []),
      ['const Node_call__instance = await flow.step(', 'await flow.awaitWorkflow("Node call (call)--await", Node_call__instance.instanceId'], // prettier-ignore
      ['const Node_call ='],
    ],
    [
      'a durable HTTP request nothing reads',
      ir([node('hit', 'http_request', { url: 'https://example.com', method: 'POST', durable: true })], []), // prettier-ignore
      ['}, async () => flow.http({'],
      ['const Node_hit =', '{ await flow.http('],
    ],
    [
      'a step in a wait’s path that nothing reads',
      ir(
        [
          node('w', 'wait_for_event', { eventType: 'go', timeout: '1 hour' }),
          node('a', 'step', { code: 'return 1;' }),
        ],
        [{ id: 'e1', source: 'w', target: 'a', label: 'onEvent' }],
      ),
      ['await flow.step("Node a (a)"'],
      ['const Node_a ='],
    ],
    [
      'a step in a try/catch’s catch path that nothing reads',
      ir(
        [
          node('t', 'try_catch', {}),
          node('a', 'step', { code: 'return 1;' }),
          node('c', 'step', { code: 'return 2;' }),
        ],
        [
          { id: 'e1', source: 't', target: 'a', label: 'try' },
          { id: 'e2', source: 't', target: 'c', label: 'catch' },
        ],
      ),
      ['await flow.step("Node c (c)"'],
      ['const Node_a =', 'const Node_c ='],
    ],
    [
      'a parallel whose path holds a step reading inputs whole',
      ir(
        [
          node('fan', 'parallel', {}),
          node('pa', 'step', { code: 'export default async function run({ inputs }) { return Object.keys(inputs); }' }), // prettier-ignore
          node('pb', 'step', { code: 'return 2;' }),
        ],
        [
          { id: 'e1', source: 'fan', target: 'pa' },
          { id: 'e2', source: 'fan', target: 'pb' },
        ],
      ),
      ['await flow.block("Node fan (fan)"'],
      ['const Node_fan ='],
    ],
    [
      'a Call Function nothing reads',
      ir([node('fn', 'sub_script', { scriptId: 'child', method: 'POST', url: '/' })], []),
      ['}, () => flow.callScript({'],
      ['const Node_fn =', '{ await flow.callScript('],
    ],
    [
      'an HTTP request (not durable) nothing reads',
      ir([node('hit', 'http_request', { url: 'https://example.com', method: 'POST' })], []),
      ['await flow.inline("Node hit (hit)", () => flow.http({'],
      ['const Node_hit ='],
    ],
    [
      'a step in a loop’s body whose value is the round’s',
      ir(
        [
          node('each', 'loop', { loopType: 'times', count: 2 }),
          node('a', 'step', { code: 'return 1;' }),
          node('after', 'step', { code: 'return Node_each.length;' }),
        ],
        [
          { id: 'e1', source: 'each', target: 'a', label: 'body' },
          { id: 'e2', source: 'each', target: 'after', label: 'then' },
        ],
      ),
      ['const Node_a = await', '_round = Node_a'],
      [],
    ],
  ])('declares only values something reads: %s', (_shape, workflow, present, absent) => {
    const entry = workflowSource(generateWorkflowBundle(workflow))
    for (const text of present) expect(entry).toContain(text)
    for (const text of absent) expect(entry).not.toContain(text)
  })
})

describe('a loop of inline code', () => {
  // A loop with no step inside is one step, and Cloudflare stores what a step returns (at most 1 MiB): a
  // list of every round's value that nothing reads is stored for nobody, and can outgrow the limit.
  const loopOf = (after: WorkflowNode) =>
    ir(
      [
        node('each', 'loop', {
          loopType: 'forEach',
          collection: 'event.payload.rows',
          itemVar: 'row',
        }),
        node('call', 'http_request', { url: 'https://example.com', method: 'POST' }),
        after,
      ],
      [
        { id: 'e1', source: 'each', target: 'call', label: 'body' },
        { id: 'e2', source: 'each', target: after.id, label: 'then' },
      ],
    )

  it('builds no list when nothing reads the loop', () => {
    const code = workflowSource(
      generateWorkflowBundle(loopOf(node('done', 'step', { code: 'return 1;' }))),
    )
    expect(code).toContain('await flow.step("Node each (each)"')
    expect(code).not.toContain('_results')
    expect(code).not.toContain('_round')
  })

  it('builds the list when a later step reads it', () => {
    const reader = node('done', 'step', { code: 'return inputs.Node_each.length;' })
    const code = workflowSource(generateWorkflowBundle(loopOf(reader)))
    expect(code).toContain('const Node_each = await flow.step("Node each (each)"')
    expect(code).toContain('_results.push(_round);')
  })
})
