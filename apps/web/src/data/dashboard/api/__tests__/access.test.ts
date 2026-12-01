import { describe, expect, it } from 'vitest'
import type { ApiInviteDetails, ApiPersonAccess } from '../../../../lib/dashboard-api'
import type { OrgMemberItem } from '@awaitstep/ir'
import {
  toEditRequest,
  toInheritedWorkspacePerson,
  toInviteView,
  toOrgMember,
  toPendingInvite,
  toOwnWorkspacePerson,
  toPersonAccess,
  toProjectPerson,
  toWorkspacesPerson,
} from '../access'

const ama = { id: 'u-1', name: 'Ama Mensah', email: 'ama@acme.test', image: null }
const dan = { id: 'u-2', name: 'Dan Kim', email: 'dan@acme.test', image: null }

describe('toOrgMember', () => {
  it('nests the person with initials and keeps the places as the API shaped them', () => {
    const row: OrgMemberItem = {
      ...dan,
      role: 'member',
      places: [
        {
          project: { id: 'p-1', name: 'Project 101', workspaceCount: 2 },
          workspace: { id: 'ws-1', name: 'Sales' },
          role: 'viewer',
        },
      ],
    }
    expect(toOrgMember(row)).toEqual({
      person: { ...dan, initials: 'DK' },
      role: 'member',
      places: row.places,
    })
  })
})

describe('toPersonAccess', () => {
  it('turns the role maps into the editor’s draft and gives projects their initial', () => {
    const row: ApiPersonAccess = {
      person: dan,
      joinedAt: '2026-10-20T00:00:00.000Z',
      orgRole: 'member',
      addToProjectId: null,
      projects: [
        {
          id: 'p-1',
          name: 'Project 101',
          workspaces: [{ id: 'ws-1', slug: 'sales', name: 'Sales', colour: 'blue' }],
        },
      ],
      projectRoles: { 'p-2': 'admin' },
      workspaceRoles: { 'ws-1': 'viewer' },
    }
    const access = toPersonAccess(row)
    expect(access.person.initials).toBe('DK')
    expect(access.projects[0]).toMatchObject({ id: 'p-1', initial: 'P' })
    expect(access.draft).toEqual({
      orgRole: 'member',
      projects: { 'p-2': 'admin' },
      workspaces: { 'ws-1': 'viewer' },
    })
  })
})

describe('the members pages’ rows', () => {
  const who = { ...dan, initials: 'DK' }
  const at = '2026-10-28T00:00:00.000Z'

  it('nest the person and keep what each list draws', () => {
    const workspaces = [
      { id: 'ws-1', name: 'Sales', colour: 'blue' as const, role: 'viewer' as const },
    ]
    expect(toProjectPerson({ ...ama, role: 'owner' })).toEqual({
      person: { ...ama, initials: 'AM' },
      role: 'owner',
    })
    expect(toWorkspacesPerson({ ...dan, workspaces })).toEqual({ person: who, workspaces })
    expect(
      toOwnWorkspacePerson({ ...dan, role: 'admin', projectRole: 'editor', lastActiveAt: at }),
    ).toEqual({ person: who, role: 'admin', projectRole: 'editor', lastActiveAt: at })
    expect(
      toInheritedWorkspacePerson({ ...dan, role: 'admin', orgRole: 'owner', lastActiveAt: null }),
    ).toEqual({ person: who, role: 'admin', orgRole: 'owner', lastActiveAt: null })
  })

  it('leave the email blank when the API kept it', () => {
    const { email: _email, ...hidden } = dan
    expect(toProjectPerson({ ...hidden, role: 'project-member' }).person.email).toBe('')
  })
})

describe('toInviteView', () => {
  const invite: ApiInviteDetails = {
    token: 'inv-1',
    org: { name: 'Acme', slug: 'acme', logo: null },
    invitedBy: ama,
    email: 'hal@example.test',
    orgRole: 'member',
    place: { kind: 'workspace', name: 'Sales', projectName: 'Project 101', role: 'editor' },
    sentAt: '2026-10-28T00:00:00.000Z',
    expiresAt: '2026-11-04T00:00:00.000Z',
  }

  it('adds the org initial and the inviter’s initials, per state', () => {
    const open = toInviteView({ state: 'open', invite, viewerEmail: 'hal@example.test' })
    expect(open.state).toBe('open')
    if (open.state === 'open') {
      expect(open.invite.org).toEqual({ name: 'Acme', initial: 'A', logo: null })
      expect(open.invite.invitedBy).toEqual({ ...ama, initials: 'AM' })
      expect(open.invite.place).toEqual(invite.place)
    }
    const expired = toInviteView({ state: 'expired', invite, askedForNew: true })
    expect(expired).toMatchObject({ state: 'expired', askedForNew: true })
    expect(toInviteView({ state: 'gone' })).toEqual({ state: 'gone' })
  })

  it('shapes a pending invite for Waiting for you, with where it leads and when it expires', () => {
    const place = {
      kind: 'workspace' as const,
      name: 'Platform',
      projectName: 'Core',
      role: 'editor' as const,
    }
    expect(
      toPendingInvite({
        token: 'inv-1',
        org: { name: 'Globex', slug: 'globex', logo: null },
        invitedBy: 'Lena Ortiz',
        orgRole: 'member',
        place,
        expiresAt: '2026-11-04T00:00:00.000Z',
      }),
    ).toEqual({
      token: 'inv-1',
      org: { name: 'Globex', initial: 'G' },
      invitedBy: 'Lena Ortiz',
      orgRole: 'member',
      place,
      expiresAt: '2026-11-04T00:00:00.000Z',
    })
  })
})

describe('toEditRequest', () => {
  it('keeps the two people and the time', () => {
    expect(
      toEditRequest({
        id: 'req-1',
        workspaceId: 'ws-1',
        from: { id: 'u-2', name: 'Dan Kim' },
        to: { id: 'u-1', name: 'Ama Mensah' },
        status: 'pending',
        at: '2026-10-28T00:00:00.000Z',
      }),
    ).toEqual({
      id: 'req-1',
      workspaceId: 'ws-1',
      from: { id: 'u-2', name: 'Dan Kim' },
      to: { id: 'u-1', name: 'Ama Mensah' },
      at: '2026-10-28T00:00:00.000Z',
    })
  })
})
