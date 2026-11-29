import { describe, expect, it } from 'vitest'
import type { PendingInvite } from '../../../types/dashboard/invites'
import { withKeptInvites } from '../kept-invites'

const invite = (token: string): PendingInvite => ({
  token,
  org: { name: 'Acme Inc', initial: 'A' },
  invitedBy: 'Ben Carter',
  orgRole: 'member',
  place: null,
  expiresAt: '2026-12-10T00:00:00.000Z',
})

describe('withKeptInvites', () => {
  it('puts an invite the list dropped back where it stood', () => {
    const rows = withKeptInvites([invite('a'), invite('c')], [{ invite: invite('b'), index: 1 }])
    expect(rows.map((r) => r.token)).toEqual(['a', 'b', 'c'])
  })

  it('does not repeat one the list still has', () => {
    const rows = withKeptInvites([invite('a')], [{ invite: invite('a'), index: 0 }])
    expect(rows.map((r) => r.token)).toEqual(['a'])
  })

  it('keeps one at the end when the list got shorter than its place', () => {
    const rows = withKeptInvites([], [{ invite: invite('b'), index: 3 }])
    expect(rows.map((r) => r.token)).toEqual(['b'])
  })
})
