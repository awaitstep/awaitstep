import type { OssFeature } from '@awaitstep/ir'
import { describe, expect, it } from 'vitest'
import { OPEN_ACCESS, appPolicyOf, type AccessPolicy } from '../lib/access-policy.js'
import type { AppExtension } from '../types.js'

const strict: AccessPolicy = { ...OPEN_ACCESS, signUpProblem: async () => 'No sign-ups here' }

describe('the app policy its extensions make', () => {
  it('lets anyone in and records everything when no extension says otherwise', async () => {
    const policy = appPolicyOf([{ id: 'plain' }])
    expect(policy.access).toBe(OPEN_ACCESS)
    expect(await policy.access.signUpProblem('a@b.test', true)).toBeNull()
    expect(await policy.access.secondStepMissing({ id: 'u-1' })).toBe(false)
    expect(await policy.disabledFeatures()).toEqual([])
    expect(await policy.auditOn()).toBe(true)
    expect(await policy.registryUrl()).toBeNull()
  })

  it('runs by the one extension that sets access', async () => {
    const policy = appPolicyOf([{ id: 'plain' }, { id: 'rules', access: strict }])
    expect(await policy.access.signUpProblem('a@b.test', true)).toBe('No sign-ups here')
  })

  it.each([
    [
      'two set access',
      [
        { id: 'a', access: strict },
        { id: 'b', access: strict },
      ],
    ],
    [
      'two choose the registry',
      [
        { id: 'a', settings: { registryUrl: async () => 'https://a.test' } },
        { id: 'b', settings: { registryUrl: async () => 'https://b.test' } },
      ],
    ],
  ] as [string, AppExtension[]][])('refuses to start where %s', (_label, extensions) => {
    expect(() => appPolicyOf(extensions)).toThrow()
  })

  it('switches off what any extension does, and records only while every one agrees', async () => {
    const policy = appPolicyOf([
      { id: 'a', settings: { disabledFeatures: async () => ['docs'], auditOn: async () => true } },
      {
        id: 'b',
        settings: { disabledFeatures: async () => ['playground'], auditOn: async () => false },
      },
    ])
    expect(await policy.disabledFeatures()).toEqual(['docs', 'playground'])
    expect(await policy.auditOn()).toBe(false)
  })

  it('answers the same list while the extensions answer the same, so the app reuses its set', async () => {
    let docsOff: readonly OssFeature[] = ['docs']
    const playgroundOff: readonly OssFeature[] = ['playground']
    const policy = appPolicyOf([
      { id: 'a', settings: { disabledFeatures: async () => docsOff } },
      { id: 'b', settings: { disabledFeatures: async () => playgroundOff } },
    ])
    const first = await policy.disabledFeatures()
    expect(await policy.disabledFeatures()).toBe(first)
    docsOff = ['docs', 'landing']
    expect(await policy.disabledFeatures()).toEqual(['docs', 'landing', 'playground'])
    const single = appPolicyOf([{ id: 'a', settings: { disabledFeatures: async () => docsOff } }])
    expect(await single.disabledFeatures()).toBe(docsOff)
  })

  it('takes the registry the one extension chose', async () => {
    const policy = appPolicyOf([
      { id: 'a', settings: { registryUrl: async () => 'https://nodes.test' } },
    ])
    expect(await policy.registryUrl()).toBe('https://nodes.test')
  })
})
