import { describe, expect, it } from 'vitest'
import type { InstanceSettings } from '@awaitstep/ir/self-host'
import { changeOf, commitDomains } from '../instance-settings-form'

const SAVED: InstanceSettings = {
  signups: 'open',
  allowedDomains: ['acme.test'],
  orgCreation: 'anyone',
  requireSecondStep: false,
}

describe('changeOf', () => {
  it('is null when nothing differs, whatever the order of the lists', () => {
    expect(changeOf(SAVED, { ...SAVED })).toBeNull()
    expect(
      changeOf(
        { ...SAVED, allowedDomains: ['acme.test', 'acme.dev'] },
        { ...SAVED, allowedDomains: ['acme.dev', 'acme.test'] },
      ),
    ).toBeNull()
  })

  it('names only the fields that changed', () => {
    expect(
      changeOf(SAVED, { ...SAVED, signups: 'invited', allowedDomains: ['acme.test', 'acme.dev'] }),
    ).toEqual({ signups: 'invited', allowedDomains: ['acme.test', 'acme.dev'] })
    expect(changeOf(SAVED, { ...SAVED, requireSecondStep: true })).toEqual({
      requireSecondStep: true,
    })
    expect(changeOf(SAVED, { ...SAVED, allowedDomains: [] })).toEqual({ allowedDomains: [] })
  })
})

describe('commitDomains', () => {
  it.each([
    ['acme.dev', ['acme.test', 'acme.dev'], '', false],
    ['@Acme.DEV, acme.test', ['acme.test', 'acme.dev'], '', false],
    ['acme.dev nope other.io', ['acme.test', 'acme.dev', 'other.io'], 'nope', true],
    ['', ['acme.test'], '', false],
  ])('%j', (text, domains, draft, hasError) => {
    const result = commitDomains(['acme.test'], text)
    expect(result.domains).toEqual(domains)
    expect(result.draft).toBe(draft)
    expect(result.error !== null).toBe(hasError)
  })
})
