import { describe, expect, it } from 'vitest'
import {
  cloudflareDefaultDeploymentConfig,
  cloudflareDeploymentConfigUiSchema as schema,
} from '@awaitstep/provider-cloudflare'
import {
  buildHints,
  groupChanged,
  resetToDefaults,
  settingChanges,
  withoutBlankItems,
} from '../deploy-settings-model'

// The real Cloudflare schema and defaults: the summaries are only as good as
// the labels the provider gives them.

const objects = buildHints(schema)
const defaults = { ...cloudflareDefaultDeploymentConfig } as Record<string, unknown>
const group = (title: string) => schema.groups.find((g) => g.title === title)!

describe('deploy settings', () => {
  it('lists what differs from the deployed settings, with the old value', () => {
    const deployed = { ...defaults }
    const now = { ...defaults, customDomains: ['a.com'], workersDev: false }
    expect(settingChanges(schema, now, deployed, objects)).toEqual([
      { what: 'Domains', now: 'a.com', before: 'none' },
      { what: 'workers.dev', now: 'off', before: 'on' },
    ])
    expect(settingChanges(schema, deployed, deployed, objects)).toEqual([])
  })

  it('counts a switch’s sub-settings as the switch’s one change, not one line each', () => {
    const off = { ...defaults, observability: false }
    expect(settingChanges(schema, off, defaults, objects)).toEqual([
      { what: 'Observability', now: 'off', before: 'on' },
    ])
    expect(groupChanged(group('Observability'), off, defaults, objects)).toBe(true)
  })

  it('drops list items left blank, so they neither fail the deploy nor read as a change', () => {
    const edited = {
      ...defaults,
      customDomains: ['a.com', '', ' '],
      routes: [{ pattern: '', zoneName: '' }],
    }
    expect(
      settingChanges(schema, edited, { ...defaults, customDomains: ['a.com'] }, objects),
    ).toEqual([])
    const sent = withoutBlankItems(schema, edited, objects)
    expect(sent.customDomains).toEqual(['a.com'])
    expect(sent.routes).toBeUndefined()
  })

  it('resets every shown setting and keeps the bindings', () => {
    const edited = {
      workersDev: false,
      customDomains: ['a.com'],
      limits: { cpuMs: 9 },
      bindings: { KV: { kind: 'kv', resourceId: 'ns' } },
    }
    const reset = resetToDefaults(schema, edited, defaults)
    expect(reset).toEqual({ ...defaults, bindings: edited.bindings })
    for (const g of schema.groups) expect(groupChanged(g, reset, defaults, objects)).toBe(false)
  })
})
