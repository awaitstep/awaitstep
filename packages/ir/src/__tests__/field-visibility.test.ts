import { describe, expect, it } from 'vitest'
import type { ConfigSchema } from '../node-definition.js'
import { subWorkflowDefinition } from '../bundled-nodes/sub-workflow.js'
import {
  configFields,
  configTabs,
  isFieldVisible,
  nodeTabs,
  visibleFields,
} from '../field-visibility.js'

const schema: ConfigSchema = {
  message: {
    label: 'Message',
    fields: {
      action: { type: 'select', label: 'Action', default: 'Send', options: ['Send', 'Update'] },
      text: { type: 'string', label: 'Text' },
      textId: {
        type: 'string',
        label: 'Text ID',
        showWhen: { field: 'action', in: ['Update'] },
      },
    },
  },
  account: {
    label: 'Account',
    fields: {
      token: { type: 'secret', label: 'Token', showWhen: { field: 'action', in: ['Send'] } },
    },
  },
}

describe('configTabs', () => {
  it('reads tabs in display order', () => {
    expect(configTabs(schema).map((tab) => [tab.id, tab.label])).toEqual([
      ['message', 'Message'],
      ['account', 'Account'],
    ])
  })

  it('reads a pre-tabs flat schema as one tab, so a dev database still loads', () => {
    const flat = { token: { type: 'secret' as const, label: 'Token' } }
    expect(configTabs(flat)).toEqual([{ id: 'config', label: 'Settings', fields: flat }])
    expect(configFields(flat)).toEqual(flat)
  })

  it('reads a flat field named configSchema as a field, not a definition', () => {
    const flat = { configSchema: { type: 'string' as const, label: 'Config schema' } }
    expect(configTabs(flat)).toEqual([{ id: 'config', label: 'Settings', fields: flat }])
  })

  it('has no tabs without a schema', () => {
    expect(configTabs(undefined)).toEqual([])
  })
})

describe('configFields', () => {
  it('flattens every tab’s fields, in tab and field order', () => {
    expect(Object.keys(configFields(schema))).toEqual(['action', 'text', 'textId', 'token'])
  })

  // Assigned into a plain object, `__proto__` replaced its prototype and the
  // field was gone, so no check could see it.
  it('keeps a field named __proto__ as a field, in either schema shape', () => {
    const tabbed = JSON.parse(
      '{"s":{"label":"S","fields":{"__proto__":{"type":"string","label":"P"},"a":{"type":"string","label":"A"}}}}',
    ) as ConfigSchema
    const flat = JSON.parse(
      '{"__proto__":{"type":"string","label":"P"},"a":{"type":"string","label":"A"}}',
    ) as ConfigSchema
    expect(Object.keys(configFields(tabbed))).toEqual(['__proto__', 'a'])
    expect(Object.keys(configFields(flat))).toEqual(['__proto__', 'a'])
  })
})

describe('visibleFields', () => {
  it('shows a field only while its showWhen field holds a listed value', () => {
    expect(Object.keys(visibleFields(schema, { action: 'Send' }))).toEqual([
      'action',
      'text',
      'token',
    ])
    expect(Object.keys(visibleFields(schema, { action: 'Update' }))).toEqual([
      'action',
      'text',
      'textId',
    ])
  })

  it('falls back to the shown field’s default when the node has not stored it', () => {
    expect(Object.keys(visibleFields(schema, {}))).toContain('token')
    expect(Object.keys(visibleFields(schema, {}))).not.toContain('textId')
  })

  it('shows a field when one of several selected values matches', () => {
    const field = {
      type: 'multiselect' as const,
      label: 'Modes',
      showWhen: { field: 'kind', in: ['a'] },
    }
    const fields = { kind: { type: 'multiselect' as const, label: 'Kind' }, mode: field }
    expect(isFieldVisible(field, fields, { kind: ['a', 'b'] })).toBe(true)
    expect(isFieldVisible(field, fields, { kind: ['b'] })).toBe(false)
  })

  // A list is only a multiselect's value; matching one against any other
  // field let a huge list in node data cost a scan per entry.
  it('matches a list only when the watched field is a multiselect', () => {
    const watched = (type: 'string' | 'multiselect') => ({
      mode: { type, label: 'Mode', options: ['a', 'b'] },
      extra: { type: 'string' as const, label: 'Extra', showWhen: { field: 'mode', in: ['b'] } },
    })
    expect(Object.keys(visibleFields(watched('multiselect'), { mode: ['a', 'b'] }))).toContain(
      'extra',
    )
    expect(Object.keys(visibleFields(watched('string'), { mode: ['a', 'b'] }))).not.toContain(
      'extra',
    )
  })

  it('hides a field whose condition names a field the node does not have', () => {
    const field = {
      type: 'string' as const,
      label: 'Broken',
      showWhen: { field: 'nope', in: ['a'] },
    }
    expect(isFieldVisible(field, { broken: field }, {})).toBe(false)
  })

  it('shows every field without showWhen', () => {
    expect(isFieldVisible({ type: 'string', label: 'Plain' }, {}, {})).toBe(true)
  })
})

describe('nodeTabs', () => {
  it('drops a tab whose fields all hide, and keeps one a feature draws itself', () => {
    const tabs = nodeTabs(
      {
        event: { label: 'Event', fields: { eventType: { type: 'string', label: 'Event' } } },
        paths: { label: 'Paths', fields: {} },
        account: {
          label: 'Account',
          fields: {
            token: { type: 'secret', label: 'Token', showWhen: { field: 'mode', in: ['x'] } },
          },
        },
      },
      { mode: 'y' },
    )
    expect(tabs.map((tab) => tab.id)).toEqual(['event', 'paths'])
  })

  it('adds Retries and Output after the node’s own tabs', () => {
    const tabs = nodeTabs(schema, {}, { kind: 'workflow', retries: true, output: true })
    expect(tabs.map((tab) => [tab.id, tab.role, tab.returnable])).toEqual([
      ['message', 'fields', undefined],
      ['account', 'fields', undefined],
      ['retries', 'retries', undefined],
      ['output', 'output', false],
    ])
  })

  it('marks Output returnable only in a function', () => {
    expect(nodeTabs(schema, {}, { kind: 'function', output: true }).at(-1)?.returnable).toBe(true)
  })

  it('adds neither tab when the node does not run as a step and gives no value', () => {
    expect(nodeTabs(schema, {}).map((tab) => tab.id)).toEqual(['message', 'account'])
  })

  it('has no tabs without a schema', () => {
    expect(nodeTabs(undefined, {})).toEqual([])
  })

  it.each([
    ['workflow', ['workflow', 'input', 'waiting', 'advanced']],
    ['function', ['workflow', 'input', 'advanced']],
  ] as const)('shows Call Workflow’s waiting settings only where it can wait (%s)', (kind, ids) => {
    const tabs = nodeTabs(subWorkflowDefinition, { waitForCompletion: true }, { kind })
    expect(tabs.map((tab) => tab.id)).toEqual(ids)
  })
})
