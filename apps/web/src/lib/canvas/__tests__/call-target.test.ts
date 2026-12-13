import { describe, expect, it } from 'vitest'
import type { WorkflowNode } from '@awaitstep/ir'
import { subScriptDefinition, subWorkflowDefinition } from '@awaitstep/ir'
import { cloudflareNameFields, paramAt, withParam } from '../call-target'
import { lockedTabs, settingsTabs, shownTab, tabOfField } from '../node-settings-tabs'

// What the call node's settings write into its saved params, and which of its
// tabs wait until something is picked or typed.

const node = (type: string, data: Record<string, unknown>): WorkflowNode => ({
  id: 'call',
  type,
  name: 'Call it',
  position: { x: 0, y: 0 },
  version: '1.0.0',
  provider: 'cloudflare',
  data,
})

describe('withParam', () => {
  it.each([
    [
      'sets a key and keeps the rest',
      { cf: { binding: 'X', retention: '30 days' }, other: 1 },
      'cf.scriptName',
      'billing',
      { cf: { binding: 'X', retention: '30 days', scriptName: 'billing' }, other: 1 },
    ],
    [
      'removes an emptied key',
      { cf: { binding: 'X', retention: '30 days' } },
      'cf.binding',
      '',
      { cf: { retention: '30 days' } },
    ],
    [
      'drops a group it empties',
      { cf: { binding: 'X' }, other: 1 },
      'cf.binding',
      '',
      { other: 1 },
    ],
    ['starts from nothing', undefined, 'cf.binding', 'SCORE', { cf: { binding: 'SCORE' } }],
    [
      'replaces a group that is not an object',
      { cf: 'junk' },
      'cf.binding',
      'B',
      { cf: { binding: 'B' } },
    ],
  ])('%s', (_, params, key, value, expected) => {
    const next = withParam(params, key, value)
    expect(next).toEqual(expected)
    expect(paramAt(next, key)).toBe(value)
  })
})

describe('cloudflareNameFields', () => {
  it.each([
    ['sub_workflow', ['scriptName', 'workflowName', 'className']],
    ['sub_script', ['scriptName']],
  ])('%s types %o', (type, keys) => {
    expect(cloudflareNameFields(type).map((field) => field.key)).toEqual(keys)
  })
})

describe('a call node’s tabs', () => {
  const workflowTabs = (data: Record<string, unknown>) => {
    const call = node('sub_workflow', data)
    return { call, tabs: settingsTabs(call, subWorkflowDefinition, { kind: 'workflow' }) }
  }

  it.each([
    [
      'nothing picked',
      { target: 'awaitstep', workflowId: '' },
      ['input', 'waiting', 'advanced', 'output'],
    ],
    [
      'a Cloudflare name missing',
      { target: 'cloudflare', params: { cf: { scriptName: 'b', workflowName: 'w' } } },
      ['input', 'waiting', 'advanced', 'output'],
    ],
    ['a pick', { target: 'awaitstep', workflowId: 'wf-score' }, []],
    [
      'every Cloudflare name',
      {
        target: 'cloudflare',
        params: { cf: { scriptName: 'b', workflowName: 'w', className: 'W' } },
      },
      [],
    ],
  ])('wait with %s: %o', (_, data, waiting) => {
    const { call, tabs } = workflowTabs(data)
    const locked = lockedTabs(call, tabs)
    expect([...locked]).toEqual(waiting)
    // The panel opens on the target's tab while the rest wait, whatever was asked for.
    if (waiting.length > 0) expect(shownTab('input', tabs, locked)).toBe('workflow')
  })

  it.each(['workflowId', 'cf.scriptName', 'cf.workflowName', 'cf.className'])(
    'marks the target’s tab for a problem with %s',
    (field) => {
      const { tabs } = workflowTabs({})
      expect(tabOfField(field, tabs, 'sub_workflow')).toBe('workflow')
    },
  )

  it.each([
    ['workflow', true],
    ['script', false],
  ] as const)('gives Call Function a Retries tab in a %s: %s', (kind, shown) => {
    const tabs = settingsTabs(node('sub_script', { scriptId: 'fn' }), subScriptDefinition, { kind })
    expect(tabs.some((tab) => tab.role === 'retries')).toBe(shown)
  })
})
