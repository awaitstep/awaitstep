import { describe, expect, it } from 'vitest'
import { awaitstepCallTargets, callTargetProblems, callTargets } from '../call-targets.js'

const node = (id: string, type: string, data: Record<string, unknown>) =>
  ({
    id,
    type,
    name: id,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data,
  }) as never

const cf = (names: Record<string, string>) => ({ params: { cf: names } })

describe('callTargets', () => {
  it('lists what Call Workflow and Call Function nodes name, and nothing else', () => {
    expect(
      callTargets({
        nodes: [
          node('a', 'sub_workflow', { target: 'awaitstep', workflowId: ' wf_1 ' }),
          node('b', 'sub_script', { target: 'awaitstep', scriptId: 'fn_1' }),
          node('c', 'step', { workflowId: 'not-a-call' }),
          node('d', 'sub_workflow', { target: 'awaitstep', workflowId: '' }),
          node('e', 'sub_script', {}),
        ],
      }),
    ).toEqual([
      { nodeId: 'a', target: 'wf_1', kind: 'awaitstep' },
      { nodeId: 'b', target: 'fn_1', kind: 'awaitstep' },
    ])
  })

  it('names the typed Worker on the Cloudflare side, and reads a node with no side as AwaitStep', () => {
    expect(
      callTargets({
        nodes: [
          node('typed', 'sub_workflow', {
            target: 'cloudflare',
            // Left over from the AwaitStep side: not what this side calls.
            workflowId: 'wf_1',
            ...cf({ scriptName: 'orders-worker', workflowName: 'orders', className: 'Orders' }),
          }),
          node('older', 'sub_script', { scriptId: 'fn_1' }),
          node('switched', 'sub_script', {
            target: 'awaitstep',
            scriptId: 'fn_2',
            ...cf({ scriptName: 'left-over' }),
          }),
        ],
      }),
    ).toEqual([
      { nodeId: 'typed', target: 'orders-worker', kind: 'cloudflare' },
      { nodeId: 'older', target: 'fn_1', kind: 'awaitstep' },
      { nodeId: 'switched', target: 'fn_2', kind: 'awaitstep' },
    ])
  })
})

describe('awaitstepCallTargets', () => {
  it('leaves out what the Cloudflare side names, which is no workflow of this instance', () => {
    expect(
      awaitstepCallTargets({
        nodes: [
          node('picked', 'sub_workflow', { target: 'awaitstep', workflowId: 'wf_1' }),
          node('typed', 'sub_workflow', {
            target: 'cloudflare',
            ...cf({ scriptName: 'awaitstep-wf_1' }),
          }),
          node('older', 'sub_script', { scriptId: 'fn_1' }),
        ],
      }),
    ).toEqual([
      { nodeId: 'picked', target: 'wf_1', kind: 'awaitstep' },
      { nodeId: 'older', target: 'fn_1', kind: 'awaitstep' },
    ])
  })
})

describe('callTargetProblems', () => {
  const allNames = cf({ scriptName: 'billing', workflowName: 'charge', className: 'Charge' })
  it.each([
    ['sub_workflow', { target: 'awaitstep' }, [['workflowId', 'Pick a workflow to call.']]],
    [
      'sub_script',
      { target: 'awaitstep', scriptId: '  ' },
      [['scriptId', 'Pick a function to call.']],
    ],
    ['sub_workflow', { target: 'awaitstep', workflowId: 'wf_1' }, []],
    [
      'sub_workflow',
      { target: 'cloudflare', workflowId: 'wf_1' },
      [
        ['cf.scriptName', 'Enter the Worker’s name.'],
        ['cf.workflowName', 'Enter the workflow’s name.'],
        ['cf.className', 'Enter the class the Worker exports.'],
      ],
    ],
    ['sub_workflow', { target: 'cloudflare', ...allNames }, []],
    ['sub_script', { target: 'cloudflare' }, [['cf.scriptName', 'Enter the Worker’s name.']]],
    // A function is called by its Worker alone.
    ['sub_script', { target: 'cloudflare', ...cf({ scriptName: 'billing' }) }, []],
    ['step', {}, []],
  ])('%s %j needs %j', (type, data, expected) => {
    expect(callTargetProblems({ type, data })).toEqual(
      expected.map(([field, message]) => ({ field, message })),
    )
  })
})
