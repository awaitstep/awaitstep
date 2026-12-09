import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Harness,
  d1Harness,
  OLD,
  pgHarness,
  seed,
  sqliteHarness,
  T0,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// An invitation is written only while what the send checked still holds,
// judged in its own INSERT: two sends at once cannot both invite an address,
// and nobody already in the organization is invited.

const NOW = '2026-10-28T12:00:00.000Z'
const LATER = '2026-11-04T12:00:00.000Z'

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('writing invitations on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const row = (id: string, email: string) => ({
    id,
    organizationId: 'org-acme',
    email,
    role: 'member',
    status: 'pending',
    inviterId: 'u-ama',
    expiresAt: LATER,
    createdAt: T0,
  })
  const invite = (
    id: string,
    email: string,
    places: { id: string; projectId: string; workspaceId: string | null; role: string }[],
  ) => ({
    id,
    organizationId: 'org-acme',
    email,
    role: 'member',
    inviterId: 'u-ama',
    expiresAt: LATER,
    places,
  })
  const places = [
    { id: 'ip-a', projectId: 'p-101', workspaceId: 'ws-sales', role: 'editor' },
    { id: 'ip-b', projectId: 'p-202', workspaceId: null, role: 'admin' },
  ]
  const stored = async () => ({
    invitations: await h.count('invitation'),
    places: await h.count('invitation_places'),
  })
  const again = (id: string, email: string) =>
    invite(id, email, [{ id: `ip-${id}`, projectId: 'p-101', workspaceId: null, role: 'viewer' }])

  it('writes each with its places, and answers the ids written', async () => {
    const written = await h.adapter.createInvitations(
      [invite('inv-1', 'Hal@example.test', places), invite('inv-2', 'ivy@example.test', [])],
      { now: NOW },
    )
    expect(written).toEqual(['inv-1', 'inv-2'])
    expect(await stored()).toEqual({ invitations: 2, places: 2 })
    const view = await h.adapter.getInvitation('inv-1')
    expect(view!.places.map((place) => [place.projectId, place.workspaceId, place.role])).toEqual(
      expect.arrayContaining([
        ['p-101', 'ws-sales', 'editor'],
        ['p-202', null, 'admin'],
      ]),
    )
  })

  // A NULL workspace name sorts first on sqlite and last on Postgres unless the statement says.
  it('lists a project before its workspaces, and names it first in the email', async () => {
    await h.adapter.createInvitations(
      [
        invite('inv-1', 'hal@example.test', [
          { id: 'ip-ws', projectId: 'p-101', workspaceId: 'ws-sales', role: 'editor' },
          { id: 'ip-p', projectId: 'p-101', workspaceId: null, role: 'viewer' },
        ]),
      ],
      { now: NOW },
    )
    const view = await h.adapter.getInvitation('inv-1')
    expect(view!.places.map((place) => place.workspaceId)).toEqual([null, 'ws-sales'])
    const resent = await h.adapter.resendInvitation(
      'inv-1',
      'org-acme',
      '2026-11-11T12:00:00.000Z',
      LATER,
    )
    expect(resent?.firstPlace).toMatchObject({ projectId: 'p-101', workspaceId: null })
  })

  it('writes none of them once an address already has an open invitation', async () => {
    await h.adapter.createInvitations([invite('inv-1', 'Hal@example.test', [])], { now: NOW })
    const written = await h.adapter.createInvitations(
      [again('inv-2', 'new@example.test'), again('inv-3', 'hal@EXAMPLE.test')],
      { now: NOW },
    )
    expect(written).toEqual([])
    expect(await stored()).toEqual({ invitations: 1, places: 0 })
  })

  it('skips only the invited address when asked to, with its places', async () => {
    await h.adapter.createInvitations([invite('inv-1', 'hal@example.test', [])], { now: NOW })
    const written = await h.adapter.createInvitations(
      [again('inv-2', 'new@example.test'), again('inv-3', 'Hal@example.test')],
      { now: NOW, pending: 'skip' },
    )
    expect(written).toEqual(['inv-2'])
    expect(await stored()).toEqual({ invitations: 2, places: 1 })
  })

  it('writes none of them once an address is in the organization, either way', async () => {
    for (const pending of ['refuse', 'skip'] as const) {
      const written = await h.adapter.createInvitations(
        [again(`inv-${pending}-1`, 'new@example.test'), again(`inv-${pending}-2`, 'Ben@acme.test')],
        { now: NOW, pending },
      )
      expect(written).toEqual([])
    }
    expect(await stored()).toEqual({ invitations: 0, places: 0 })
  })

  it('invites again an address whose invitation expired or was withdrawn, or is another organization’s', async () => {
    await h.db.insert(h.schema.invitation).values([
      { ...row('old-1', 'hal@example.test'), expiresAt: OLD },
      { ...row('old-2', 'hal@example.test'), status: 'canceled' },
      { ...row('old-3', 'hal@example.test'), organizationId: 'org-globex', inviterId: 'u-cleo' },
    ])
    expect(
      await h.adapter.createInvitations([again('inv-1', 'hal@example.test')], { now: NOW }),
    ).toEqual(['inv-1'])
  })

  it('holds the organization on Postgres, so two sends cannot pass each other', async () => {
    if (!h.queries) return
    h.queries.length = 0
    await h.adapter.createInvitations([invite('inv-1', 'hal@example.test', places)], {
      now: NOW,
    })
    expect(h.queries.map((query) => query.split(' ')[0])).toEqual(['select', 'insert', 'insert'])
    expect(h.queries[0]).toMatch(/for no key update/)
  })
})
