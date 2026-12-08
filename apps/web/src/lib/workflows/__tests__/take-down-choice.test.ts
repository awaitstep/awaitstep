import { describe, expect, it } from 'vitest'
import type { ItemLiveAccount } from '@awaitstep/ir'
import { takeDownChoice } from '../take-down-choice'

function live(accountId: string, overrides: Partial<ItemLiveAccount> = {}): ItemLiveAccount {
  return {
    accountId,
    account: `Account ${accountId}`,
    versionId: `v-${accountId}`,
    version: 1,
    deployedAt: '2026-10-21T00:00:00.000Z',
    locked: false,
    ...overrides,
  }
}

describe('takeDownChoice', () => {
  it('stops on the only account, asking nothing', () => {
    const one = live('a')
    expect(takeDownChoice([one], 'a')).toEqual({
      target: one,
      choosing: false,
      lockedReason: null,
    })
  })

  it('asks which when more than one is live', () => {
    expect(takeDownChoice([live('a'), live('b')], 'a').choosing).toBe(true)
  })

  it('never stops on another account because the picked one went away', () => {
    const b = live('b')
    const choice = takeDownChoice([b], 'a')
    expect(choice.target).toBeUndefined()
    expect(choice.choosing).toBe(true)
  })

  it('gives the reason when the chosen account’s live version is locked', () => {
    const locked = live('a', { account: 'Production', version: 3, locked: true })
    expect(takeDownChoice([locked], 'a')).toEqual({
      target: locked,
      choosing: false,
      lockedReason: 'Version 3 is locked on Production. Unlock it before taking it down.',
    })
  })

  it('leaves an unlocked account free while another is locked', () => {
    const locked = live('a', { account: 'Production', locked: true })
    const free = live('b', { account: 'Staging' })
    const choice = takeDownChoice([locked, free], 'b')
    expect(choice.target).toBe(free)
    expect(choice.lockedReason).toBeNull()
    expect(takeDownChoice([locked, free], 'a').lockedReason).toContain('Production')
  })

  it('names the version as the API does when its number is not known', () => {
    const locked = live('a', { account: 'Production', version: null, locked: true })
    expect(takeDownChoice([locked], 'a').lockedReason).toBe(
      'The live version is locked on Production. Unlock it before taking it down.',
    )
  })
})
