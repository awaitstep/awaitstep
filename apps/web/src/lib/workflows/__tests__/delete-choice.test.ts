import { describe, expect, it } from 'vitest'
import { deleteLocks } from '../delete-choice'

describe('deleteLocks', () => {
  it('refuses nothing until the counts are known, or while nothing is locked', () => {
    expect(deleteLocks(undefined)).toEqual([])
    expect(
      deleteLocks({
        versions: 2,
        runs: 3,
        lockedLive: [],
        deployed: false,
        calledBy: { count: 0, first: [] },
      }),
    ).toEqual([])
  })

  it('names each account running a locked live version, with the version to unlock', () => {
    expect(
      deleteLocks({
        versions: 3,
        runs: 3,
        lockedLive: [
          { accountId: 'c-prod', account: 'Production', versionId: 'v-3', version: 3 },
          { accountId: 'c-eu', account: 'EU', versionId: 'v-2', version: 2 },
        ],
        deployed: true,
        calledBy: { count: 0, first: [] },
      }),
    ).toEqual([
      {
        accountId: 'c-prod',
        versionId: 'v-3',
        reason: 'Version 3 is locked on Production. Unlock it before deleting.',
      },
      {
        accountId: 'c-eu',
        versionId: 'v-2',
        reason: 'Version 2 is locked on EU. Unlock it before deleting.',
      },
    ])
  })
})
