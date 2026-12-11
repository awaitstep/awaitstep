import { describe, expect, it } from 'vitest'
import { awaitstepCallTargets, callTargets } from '../call-targets.js'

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

describe('callTargets', () => {
  it('lists what Call Workflow and Call Function nodes name, and nothing else', () => {
    expect(
      callTargets({
        nodes: [
          node('a', 'sub_workflow', { workflowId: ' wf_1 ' }),
          node('b', 'sub_script', { scriptId: 'orders-fn' }),
          node('c', 'step', { workflowId: 'not-a-call' }),
          node('d', 'sub_workflow', { workflowId: '' }),
          node('e', 'sub_script', {}),
          node('f', 'sub_script', { workerName: 'older-fn' }),
        ],
      }),
    ).toEqual([
      { nodeId: 'a', target: 'wf_1', kind: 'awaitstep' },
      { nodeId: 'b', target: 'orders-fn', kind: 'awaitstep' },
      { nodeId: 'f', target: 'older-fn', kind: 'awaitstep' },
    ])
  })

  it('says which tab named the target, and reads a node saved before the tabs as AwaitStep', () => {
    expect(
      callTargets({
        nodes: [
          node('picked', 'sub_workflow', { target: 'awaitstep', workflowId: 'wf_1' }),
          node('typed', 'sub_workflow', {
            target: 'cloudflare',
            workflowId: 'orders-worker',
            params: { cf: { workflowName: 'orders', className: 'OrdersWorkflow' } },
          }),
          node('older', 'sub_script', { scriptId: 'orders-fn' }),
        ],
      }),
    ).toEqual([
      { nodeId: 'picked', target: 'wf_1', kind: 'awaitstep' },
      { nodeId: 'typed', target: 'orders-worker', kind: 'cloudflare' },
      { nodeId: 'older', target: 'orders-fn', kind: 'awaitstep' },
    ])
  })
})

describe('awaitstepCallTargets', () => {
  it('leaves out what a Cloudflare tab names, which is no workflow of this instance', () => {
    expect(
      awaitstepCallTargets({
        nodes: [
          node('picked', 'sub_workflow', { target: 'awaitstep', workflowId: 'wf_1' }),
          node('typed', 'sub_workflow', { target: 'cloudflare', workflowId: 'awaitstep-wf_1' }),
          node('older', 'sub_script', { scriptId: 'orders-fn' }),
        ],
      }),
    ).toEqual([
      { nodeId: 'picked', target: 'wf_1', kind: 'awaitstep' },
      { nodeId: 'older', target: 'orders-fn', kind: 'awaitstep' },
    ])
  })
})
