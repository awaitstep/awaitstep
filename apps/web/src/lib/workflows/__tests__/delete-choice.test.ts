import { describe, expect, it } from 'vitest'
import { deleteBlockedReason } from '../delete-choice'

describe('deleteBlockedReason', () => {
  it('blocks nothing until the counts are known', () => {
    expect(deleteBlockedReason(undefined)).toBeNull()
  })

  it('blocks nothing while no account runs a locked version', () => {
    expect(deleteBlockedReason({ versions: 2, runs: 3, lockedLive: 0 })).toBeNull()
  })

  it('gives the reason while an account runs a locked live version', () => {
    expect(deleteBlockedReason({ versions: 2, runs: 3, lockedLive: 1 })).toBe(
      'A live version is locked. Unlock it before deleting.',
    )
  })
})
