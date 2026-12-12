import { describe, expect, it } from 'vitest'
import { getSubWorkflowBindings } from '../../../codegen/generators/sub-workflow.js'
import { getSubScriptBindings } from '../../../codegen/generators/sub-script.js'
import { awaitstepCallBinding } from '../../../naming.js'

const call = (type: string, data: Record<string, unknown>) => ({ type, data })
const cf = (names: Record<string, string>) => ({ params: { cf: names } })

const live = {
  wf_1: { serviceName: 'awaitstep-wf_1', deployedName: 'awaitstep-wf_1', entryClass: 'ScoreLead' },
  fn_1: { serviceName: 'awaitstep-fn_1' },
}

describe('getSubWorkflowBindings', () => {
  it('binds an AwaitStep target by its id-derived name, with the Worker, workflow and class its deploy recorded', () => {
    expect(
      getSubWorkflowBindings(
        [call('sub_workflow', { target: 'awaitstep', workflowId: 'wf_1' })],
        live,
      ),
    ).toEqual([
      {
        binding: 'AWAITSTEP_WF_wf__1',
        name: 'awaitstep-wf_1',
        className: 'ScoreLead',
        scriptName: 'awaitstep-wf_1',
      },
    ])
  })

  it('binds a Cloudflare target as typed, ignoring an id left from the AwaitStep side', () => {
    expect(
      getSubWorkflowBindings([
        call('sub_workflow', {
          target: 'cloudflare',
          workflowId: 'wf_1',
          ...cf({
            scriptName: 'billing-worker',
            workflowName: 'charge-card',
            className: 'ChargeCard',
          }),
        }),
      ]),
    ).toEqual([
      {
        binding: 'CHARGE_CARD',
        name: 'charge-card',
        className: 'ChargeCard',
        scriptName: 'billing-worker',
      },
    ])
  })

  it('leaves the class of an AwaitStep target no deploy resolved unknown', () => {
    expect(
      getSubWorkflowBindings([call('sub_workflow', { target: 'awaitstep', workflowId: 'wf_2' })]),
    ).toEqual([
      { binding: 'AWAITSTEP_WF_wf__2', name: 'awaitstep-wf-2', scriptName: 'awaitstep-wf-2' },
    ])
  })

  it('binds one target once, uses cf.binding, and skips nodes naming nothing', () => {
    expect(
      getSubWorkflowBindings(
        [
          call('sub_workflow', { target: 'awaitstep', workflowId: 'wf_1' }),
          call('sub_workflow', { target: 'awaitstep', workflowId: 'wf_1' }),
          call('sub_workflow', {
            target: 'awaitstep',
            workflowId: 'wf_1',
            ...cf({ binding: 'SCORE' }),
          }),
          call('sub_workflow', { target: 'awaitstep', workflowId: '' }),
          call('sub_workflow', { target: 'cloudflare' }),
          call('step', { workflowId: 'wf_1' }),
        ],
        live,
      ).map((binding) => binding.binding),
    ).toEqual(['AWAITSTEP_WF_wf__1', 'SCORE'])
  })
})

describe('getSubScriptBindings', () => {
  it.each([
    [
      'an AwaitStep target, to the Worker live on the account',
      { target: 'awaitstep', scriptId: 'fn_1' },
      { binding: 'AWAITSTEP_FN_fn__1', service: 'awaitstep-fn_1' },
    ],
    [
      'an AwaitStep target no deploy resolved, to the Worker its id deploys as',
      { target: 'awaitstep', scriptId: 'fn_2' },
      { binding: 'AWAITSTEP_FN_fn__2', service: 'awaitstep-fn-2' },
    ],
    [
      'a Cloudflare target, to the Worker typed',
      { target: 'cloudflare', scriptId: 'fn_1', ...cf({ scriptName: 'billing-worker' }) },
      { binding: 'BILLING_WORKER', service: 'billing-worker' },
    ],
  ])('binds %s', (_, data, expected) => {
    expect(getSubScriptBindings([call('sub_script', data)], live)).toEqual([expected])
  })
})

describe('awaitstepCallBinding', () => {
  it('never gives two ids one binding, whatever their case or punctuation', () => {
    const ids = ['abc', 'ABC', 'a_b', 'a-b', 'a__b', 'a_-b', 'a.b', 'aB_c-D']
    const names = ids.map((id) => awaitstepCallBinding('workflow', id))
    expect(new Set(names).size).toBe(ids.length)
    for (const name of names) expect(name).toMatch(/^[A-Za-z_][A-Za-z0-9_]*$/)
    expect(awaitstepCallBinding('workflow', 'x')).not.toBe(awaitstepCallBinding('script', 'x'))
  })
})
