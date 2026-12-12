import { describe, expect, it } from 'vitest'
import { bundledNodeDefinitions, type WorkflowNode } from '@awaitstep/ir'
import { graphExpressionProblems, nodeReaders, resolveNodeExpressions } from '../index.js'
import { generateSubScript } from '../graph/generators/sub-script.js'
import { generateSubWorkflow } from '../graph/generators/sub-workflow.js'
import type { GenerationContext } from '../graph/internal.js'

// A call set as a form sends the object its inputs make, with each `{{…}}`
// compiled as the value it names.

const ctx = { varName: (id: string) => id } as unknown as GenerationContext

function callNode(
  type: 'sub_workflow' | 'sub_script',
  data: Record<string, unknown>,
): WorkflowNode {
  return {
    id: 'charge',
    name: 'charge',
    type,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data: {
      target: 'awaitstep',
      ...(type === 'sub_workflow' ? { workflowId: 'wf-bill' } : { scriptId: 'fn-bill' }),
      ...data,
    },
  }
}

const generate = (node: WorkflowNode) => {
  const resolved = resolveNodeExpressions(node, (id) => id)
  return node.type === 'sub_workflow'
    ? generateSubWorkflow(resolved, ctx, 'script')
    : generateSubScript(resolved, ctx, 'script')
}

/** The `key` option of the call's options object, evaluated against `scope`. */
function sent(code: string, key: 'input' | 'body', scope: Record<string, unknown>): unknown {
  const match = /flow\.(?:startWorkflow|callScript)\((\{.*\})\);$/.exec(code)
  if (!match) throw new Error(`no call in ${code}`)
  const evaluate = new Function(...Object.keys(scope), `return ${match[1]}`)
  return (evaluate(...Object.values(scope)) as Record<string, unknown>)[key]
}

describe('a call set as a form', () => {
  const inputs = {
    email: '{{lookup.email}}',
    seats: 3,
    note: 'Hi {{lookup.name}}',
    tags: ['a', 'b'],
    plan: 'pro',
    skipped: '',
  }
  const scope = { lookup: { email: 'a@b.co', name: 'Ama' } }
  const expected = {
    email: 'a@b.co',
    seats: 3,
    note: 'Hi Ama',
    tags: ['a', 'b'],
    plan: 'pro',
  }

  it('starts a workflow with the object its inputs make, over its code', () => {
    const code = generate(callNode('sub_workflow', { inputs, input: '{ ignored: true }' }))
    expect(code).not.toContain('ignored')
    expect(sent(code, 'input', scope)).toEqual(expected)
  })

  it('keeps a whole expression’s value as it is: a number stays a number', () => {
    const code = generate(callNode('sub_workflow', { inputs: { seats: '{{count.result}}' } }))
    expect(code).toContain('input: { seats: count.result }')
  })

  it('sends a function the object its inputs make as the body', () => {
    const code = generate(callNode('sub_script', { method: 'POST', url: '/', inputs }))
    expect(sent(code, 'body', scope)).toEqual(expected)
  })

  it('sends an empty object when the form is set but empty', () => {
    expect(generate(callNode('sub_workflow', { inputs: {} }))).toContain('input: {}')
  })

  it('never writes a key that could set the prototype', () => {
    const data = JSON.parse('{"inputs":{"__proto__":{"admin":true},"ok":1}}')
    const code = generate(callNode('sub_workflow', data))
    expect(code).toContain('input: { ok: 1 }')
  })

  it('writes a nested __proto__ key computed, so it is sent rather than setting the prototype', () => {
    const data = JSON.parse('{"inputs":{"meta":{"__proto__":{"a":1},"b":2}}}')
    const code = generate(callNode('sub_workflow', data))
    expect(sent(code, 'input', {})).toEqual(JSON.parse('{"meta":{"__proto__":{"a":1},"b":2}}'))
  })

  it('sends its code on the Cloudflare side, whatever inputs the node still holds', () => {
    const node = callNode('sub_workflow', {
      target: 'cloudflare',
      inputs: { email: 'a@b.co' },
      input: '{ email: lookup.email }',
      params: { cf: { scriptName: 'billing', workflowName: 'charge', className: 'Charge' } },
    })
    expect(generate(node)).toContain('input: { email: lookup.email }')
  })

  it('sends the code when no inputs are set, as before', () => {
    const code = generate(callNode('sub_workflow', { input: '{ email: lookup.email }' }))
    expect(code).toContain('input: { email: lookup.email }')
  })
})

describe('the code a form replaces', () => {
  // The form is in use: the code left on the node is neither sent, checked nor a read.
  const lookup: WorkflowNode = {
    ...callNode('sub_workflow', {}),
    id: 'lookup',
    name: 'lookup',
    type: 'step',
    data: { code: 'return 1' },
  }
  const call = callNode('sub_workflow', {
    inputs: { seats: 2 },
    input: '{ email: {{gone.email}}, id: lookup }',
  })
  const ir = {
    nodes: [lookup, call],
    edges: [{ id: 'e', source: 'lookup', target: 'charge' }],
    entryNodeId: 'lookup',
  }
  const definitionOf = (type: string) => bundledNodeDefinitions.find((d) => d.id === type)

  // The same node written as code: its code is checked, and reads the step.
  const asCode = { ...ir, nodes: [lookup, { ...call, data: { ...call.data, inputs: undefined } }] }

  it('is not checked for expressions', () => {
    expect(graphExpressionProblems(ir, definitionOf)).toEqual([])
    expect(graphExpressionProblems(asCode, definitionOf)).not.toEqual([])
  })

  it('is not a read of the step it names', () => {
    expect(nodeReaders(ir, 'lookup')).toEqual([])
    expect(nodeReaders(asCode, 'lookup')).not.toEqual([])
  })
})
