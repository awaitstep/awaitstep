import { describe, expect, it } from 'vitest'
import type { InstanceFeatures, InstanceSettingsChange } from '@awaitstep/ir/self-host'
import {
  featuresChange,
  featuresValues,
  switchState,
  withSwitch,
  type FeaturesValues,
} from '../instance-features-form'

const SAVED: InstanceFeatures = { disabledFeatures: ['docs'], auditLog: true, registryUrl: null }

describe('featuresChange', () => {
  it('is null when nothing differs, whatever the order of the switches', () => {
    expect(featuresChange(SAVED, featuresValues(SAVED))).toBeNull()
    expect(
      featuresChange(
        { ...SAVED, disabledFeatures: ['docs', 'landing'] },
        { ...featuresValues(SAVED), disabledFeatures: ['landing', 'docs'] },
      ),
    ).toBeNull()
  })

  it.each([
    ['the audit log turned off', { auditLog: false }, { auditLog: false }],
    [
      'a registry typed',
      { registryUrl: ' https://nodes.example.com ' },
      { registryUrl: 'https://nodes.example.com' },
    ],
    ['a switch flipped', { disabledFeatures: [] }, { disabledFeatures: [] }],
  ] as [string, Partial<FeaturesValues>, InstanceSettingsChange][])(
    'names only %s',
    (_label, edit, change) => {
      expect(featuresChange(SAVED, { ...featuresValues(SAVED), ...edit })).toEqual(change)
    },
  )

  it('sees no change in the saved registry typed with a trailing slash or other case', () => {
    const saved = { ...SAVED, registryUrl: 'https://nodes.example.com' }
    expect(
      featuresChange(saved, {
        ...featuresValues(saved),
        registryUrl: 'https://Nodes.example.com/',
      }),
    ).toBeNull()
  })

  it('goes back to the configured registry when the field is emptied', () => {
    const saved = { ...SAVED, registryUrl: 'https://nodes.example.com' }
    expect(featuresValues(saved).registryUrl).toBe('https://nodes.example.com')
    expect(featuresChange(saved, { ...featuresValues(saved), registryUrl: '  ' })).toEqual({
      registryUrl: null,
    })
  })
})

describe('withSwitch', () => {
  it('turns a feature off and on again without touching the others', () => {
    expect(withSwitch(['docs'], 'playground', false)).toEqual(['docs', 'playground'])
    expect(withSwitch(['docs', 'playground'], 'docs', true)).toEqual(['playground'])
    expect(withSwitch(['docs'], 'docs', false)).toEqual(['docs'])
  })
})

describe('switchState', () => {
  it.each([
    ['saved on', 'docs', [], {}, { on: true, lockedReason: undefined }],
    ['saved off', 'docs', ['docs'], {}, { on: false, lockedReason: undefined }],
    [
      'off in the install’s configuration, whatever is saved',
      'connections.apiTokens',
      [],
      { 'connections.apiTokens': { reason: 'config', on: false } },
      { on: false, lockedReason: 'config' },
    ],
    [
      'held on while there is no other way to connect',
      'connections.apiTokens',
      ['connections.apiTokens'],
      { 'connections.apiTokens': { reason: 'needs OAuth', on: true } },
      { on: true, lockedReason: 'needs OAuth' },
    ],
  ] as const)('%s', (_name, name, disabled, locks, expected) => {
    expect(switchState(name, [...disabled], locks)).toEqual(expected)
  })
})
