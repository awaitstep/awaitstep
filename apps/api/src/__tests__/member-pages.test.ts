import { beforeEach, describe, expect, it } from 'vitest'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// The members pages' lists on a real database: who reads each, and what a row carries.

const PERSON = ['email', 'id', 'image', 'name']
const keys = (value: unknown) => Object.keys(value as Record<string, unknown>).sort()

describe('the members pages', () => {
  let h: SqliteApp

  beforeEach(async () => {
    h = createSqliteApp()
    await seedAcme(h)
  })

  const get = (path: string, user: string) => h.app.request(`/api${path}`, h.as(user))
  const rows = async (path: string, user: string) => (await (await get(path, user)).json()).data
  const ids = async (path: string, user: string) =>
    (await rows(path, user)).map((row: { id: string }) => row.id)

  it('lists the organization’s people with their places', async () => {
    const people = await rows('/org-page/members?org=acme', 'u-ama')
    expect(people.map((row: { id: string }) => row.id)).toEqual([
      'u-ama',
      'u-ben',
      'u-dan',
      'u-eve',
      'u-fay',
      'u-gus',
    ])
    expect(keys(people[0])).toEqual([...PERSON, 'places', 'role'].sort())
    expect(people[0].places).toEqual([])
    expect(people[3].places).toEqual([
      {
        project: { id: 'p-101', name: 'Project 101', workspaceCount: 2 },
        workspace: { id: 'ws-sales', name: 'Sales' },
        role: 'viewer',
      },
    ])
    expect((await get('/org-page/members?org=acme', 'u-hal')).status).toBe(404)
  })

  it('shows a member the people they share a place with, without their emails', async () => {
    const people = await rows('/org-page/members?org=acme', 'u-gus')
    expect(people.map((row: { id: string }) => row.id)).not.toContain('u-fay')
    for (const person of people) expect('email' in person).toBe(person.id === 'u-gus')
  })

  it('walks the list by cursor and refuses one that isn’t its own', async () => {
    const first = await (await get('/org-page/members?org=acme&limit=2', 'u-ama')).json()
    expect(first.data).toHaveLength(2)
    expect(
      await ids(
        `/org-page/members?org=acme&limit=2&cursor=${encodeURIComponent(first.nextCursor)}`,
        'u-ama',
      ),
    ).toEqual(['u-dan', 'u-eve'])
    for (const cursor of ['nope', '["a"]', '["a\\u0000","b"]', '{}']) {
      const res = await get(
        `/org-page/members?org=acme&cursor=${encodeURIComponent(cursor)}`,
        'u-ama',
      )
      expect(res.status).toBe(422)
    }
  })

  it('splits a project’s people, to its members and those in its workspaces', async () => {
    const whole = await rows('/projects/p-101/page/members/whole', 'u-ama')
    expect(whole.map((row: { id: string; role: string }) => [row.id, row.role])).toEqual([
      ['u-ama', 'owner'],
      ['u-ben', 'org-admin'],
      ['u-dan', 'project-member'],
    ])
    expect(keys(whole[0])).toEqual([...PERSON, 'role'].sort())
    const only = await rows('/projects/p-101/page/members/workspaces', 'u-ama')
    expect(only.map((row: { id: string }) => row.id)).toEqual(['u-eve', 'u-gus'])
    expect(only[0].workspaces).toEqual([
      { id: 'ws-sales', name: 'Sales', colour: expect.any(String), role: 'viewer' },
    ])
    // Gus works in Ops only: Eve, in Sales, is not theirs to see here.
    expect(await ids('/projects/p-101/page/members/workspaces', 'u-gus')).toEqual(['u-gus'])
    for (const list of ['whole', 'workspaces']) {
      expect((await get(`/projects/p-101/page/members/${list}`, 'u-fay')).status).toBe(404)
      expect((await get(`/projects/p-101/page/members/${list}`, 'u-hal')).status).toBe(404)
    }
  })

  it('splits a workspace’s people by where their role comes from', async () => {
    const own = await rows('/workspaces/ws-sales/page/members/own', 'u-ama')
    expect(own.map((row: { id: string }) => row.id)).toEqual(['u-eve'])
    expect(keys(own[0])).toEqual([...PERSON, 'lastActiveAt', 'projectRole', 'role'].sort())
    const inherited = await rows('/workspaces/ws-sales/page/members/inherited', 'u-ama')
    expect(
      inherited.map((row: { id: string; role: string; orgRole: string | null }) => [
        row.id,
        row.role,
        row.orgRole,
      ]),
    ).toEqual([
      ['u-ama', 'admin', 'owner'],
      ['u-ben', 'admin', 'admin'],
      ['u-dan', 'editor', null],
    ])
    expect(keys(inherited[0])).toEqual([...PERSON, 'lastActiveAt', 'orgRole', 'role'].sort())
    for (const list of ['own', 'inherited', 'leaving']) {
      expect((await get(`/workspaces/ws-sales/page/members/${list}`, 'u-gus')).status).toBe(404)
    }
  })

  it('says whether leaving has another workspace to land in', async () => {
    const leaving = async (user: string) =>
      (await get('/workspaces/ws-sales/page/members/leaving', user)).json()
    expect(await leaving('u-dan')).toEqual({ opensAnother: true })
    expect(await leaving('u-eve')).toEqual({ opensAnother: false })
  })

  it('lists invitations to owners and admins only', async () => {
    const sent = await h.app.request(
      '/api/invitations?org=acme',
      h.as(
        'u-ama',
        h.json({
          emails: ['new@acme.test'],
          role: 'member',
          places: [{ projectId: 'p-101', workspaceId: 'ws-ops', role: 'editor' }],
        }),
      ),
    )
    expect(sent.status).toBe(201)
    const invitations = await rows('/org-page/invitations?org=acme', 'u-ben')
    expect(invitations).toEqual([
      {
        id: expect.any(String),
        email: 'new@acme.test',
        role: 'member',
        places: [{ project: 'Project 101', workspace: 'Ops', role: 'editor' }],
        sentAt: expect.any(String),
      },
    ])
    expect((await get('/org-page/invitations?org=acme', 'u-dan')).status).toBe(403)
    expect((await get('/org-page/invitations?org=acme', 'u-hal')).status).toBe(404)
  })
})
