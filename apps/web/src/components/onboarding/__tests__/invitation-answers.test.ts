import { describe, expect, it } from 'vitest'
import type { PendingInvite } from '../../../types/dashboard/invites'
import {
  invitationsLead,
  invitationsTitle,
  inviteLine,
  allJoined,
  leavePath,
  markAnswered,
  settleAccepts,
  type AnsweredInvite,
} from '../invitation-answers'

function invite(token: string, over: Partial<PendingInvite> = {}): PendingInvite {
  return {
    token,
    org: { name: 'Acme Inc', initial: 'A' },
    invitedBy: 'Ben Carter',
    orgRole: 'member',
    place: { kind: 'workspace', name: 'Sales', projectName: 'CRM', role: 'editor' },
    expiresAt: '2026-12-10T00:00:00.000Z',
    ...over,
  }
}

const accepted = (token: string, landing: AnsweredInvite['landing']): AnsweredInvite => ({
  invite: invite(token),
  index: 0,
  answer: 'accepted',
  landing,
})

describe('inviteLine', () => {
  it.each([
    ['a workspace invite', invite('a'), 'Ben Carter · Editor in Sales'],
    [
      'a project invite',
      invite('a', { place: { kind: 'project', name: 'CRM', role: 'member' } }),
      'Ben Carter · Project member in CRM',
    ],
    ['an admin invite', invite('a', { orgRole: 'admin', place: null }), 'Ben Carter · Admin'],
    ['a bare member invite', invite('a', { place: null }), 'Ben Carter · Member'],
  ])('%s', (_case, row, line) => {
    expect(inviteLine(row)).toBe(line)
  })
})

describe('the heading', () => {
  it('counts the teams', () => {
    expect(invitationsTitle(1)).toBe('A team is waiting for you')
    expect(invitationsTitle(3)).toBe('3 teams are waiting for you')
    expect(invitationsLead(1, 'ama@acme.test')).toBe('The invite was sent to ama@acme.test.')
    expect(invitationsLead(2, 'ama@acme.test')).toBe('The invites were sent to ama@acme.test.')
  })
})

describe('answering', () => {
  const rows = [invite('a'), invite('b')]
  const sales = { org: 'acme', project: 'crm', workspace: 'sales' }

  it('marks each invite where it stands, replacing an earlier answer', () => {
    const declined = markAnswered([], rows, [rows[1]!], 'declined')
    expect(declined).toEqual([{ invite: rows[1], index: 1, answer: 'declined' }])
    expect(markAnswered(declined, rows, [rows[1]!], 'accepted')).toEqual([
      { invite: rows[1], index: 1, answer: 'accepted' },
    ])
  })

  it('settles each Accept on its own, and leaves other answers alone', () => {
    // b was declined while a's Accept ran: its answer must survive a's result.
    const current = markAnswered(
      markAnswered([], rows, [rows[0]!], 'accepted'),
      rows,
      [rows[1]!],
      'declined',
    )
    expect(settleAccepts(current, [{ token: 'a', landing: sales }])).toEqual([
      { invite: rows[0], index: 0, answer: 'accepted', landing: sales },
      { invite: rows[1], index: 1, answer: 'declined' },
    ])
  })

  it('keeps a refused invite on the page with why', () => {
    const current = markAnswered([], rows, rows, 'accepted')
    const after = settleAccepts(current, [
      { token: 'a', landing: sales },
      { token: 'b', error: 'This invite has expired' },
    ])
    expect(after[1]).toEqual({
      invite: rows[1],
      index: 1,
      answer: 'refused',
      error: 'This invite has expired',
    })
    expect(settleAccepts(current, [{ token: 'b' }])[1]!.error).toBe('Couldn’t accept the invite')
  })

  it('is all joined only when every row has its landing', () => {
    const marked = markAnswered([], rows, rows, 'accepted')
    // Marked while the request runs: not joined yet.
    expect(allJoined(rows, marked)).toBe(false)
    const both = settleAccepts(marked, [
      { token: 'a', landing: sales },
      { token: 'b', landing: { org: 'globex' } },
    ])
    expect(allJoined(rows, both)).toBe(true)
    expect(
      allJoined(rows, settleAccepts(marked, [{ token: 'a', landing: sales }, { token: 'b' }])),
    ).toBe(false)
    expect(
      allJoined(rows, settleAccepts(marked.slice(0, 1), [{ token: 'a', landing: sales }])),
    ).toBe(false)
    expect(allJoined([], [])).toBe(false)
  })
})

describe('leavePath', () => {
  const sales = { org: 'acme', project: 'crm', workspace: 'sales' }

  it.each<[string, AnsweredInvite[], string | undefined, string]>([
    ['one joined: its workspace', [accepted('a', sales)], '/elsewhere', '/acme/crm/sales/overview'],
    [
      'one joined, org only: its projects',
      [accepted('a', { org: 'acme' })],
      undefined,
      '/acme/projects',
    ],
    [
      'several joined: /dashboard',
      [accepted('a', sales), accepted('b', { org: 'globex' })],
      undefined,
      '/dashboard',
    ],
    ['none joined: where they were heading', [], '/acme/projects', '/acme/projects'],
    [
      'one joined, one refused: the joined one',
      [accepted('a', sales), { invite: invite('b'), index: 1, answer: 'refused', error: 'x' }],
      undefined,
      '/acme/crm/sales/overview',
    ],
    [
      'only declines: /dashboard',
      [{ invite: invite('a'), index: 0, answer: 'declined' }],
      undefined,
      '/dashboard',
    ],
  ])('%s', (_case, answered, next, expected) => {
    expect(leavePath(answered, next)).toBe(expected)
  })
})
