import { beforeEach, describe, expect, it } from 'vitest'
import { presetPermissions, type KeyPermissions } from '@awaitstep/ir'
import { createSqliteApp, type SqliteApp } from './sqlite-app.js'

// One approval of an agent app for several projects, on a real database: the
// grant holds what the person's role allows in every one of them, never more,
// and never a project they can't open.

const CLIENT = 'https://agent.example/client.json'
let h: SqliteApp

const as = (user: string, body?: unknown) => ({
  method: body ? 'POST' : 'GET',
  headers: { 'x-test-user': user, 'content-type': 'application/json' },
  ...(body !== undefined && { body: JSON.stringify(body) }),
})

const approve = (user: string, projectIds: string[], permissions: KeyPermissions) =>
  h.app.request(
    '/api/api-keys/oauth-grant?org=acme',
    as(user, { level: 'project', projectIds, permissions, clientId: CLIENT, clientName: 'Agent' }),
  )

const page = async (user: string) =>
  (await (
    await h.app.request(
      `/api/api-keys/oauth-grant/page?org=acme&client_id=${encodeURIComponent(CLIENT)}`,
      as(user),
    )
  ).json()) as {
    places: { key: string; role: string | null }[]
    existing: { access: string; level: string; places: { key: string; name: string }[] } | null
  }

beforeEach(async () => {
  h = createSqliteApp({
    mcp: { resource: 'http://x/api/mcp', tokens: async () => null, challenge: async () => '' },
  })
  await h.seed.org('org-acme', 'Acme', 'acme')
  await h.seed.org('org-far', 'Far', 'far')
  for (const [id, name] of [
    ['ed', 'Ed'],
    ['olu', 'Olu'],
  ] as const) {
    await h.seed.person(id, name, `${id}@acme.test`)
    await h.seed.session(id)
  }
  await h.seed.member('olu', 'org-acme', 'owner')
  await h.seed.member('ed', 'org-acme', 'member')
  await h.seed.project('p-sales', 'org-acme', 'Sales', 'sales')
  await h.seed.project('p-support', 'org-acme', 'Support', 'support')
  await h.seed.project('p-secret', 'org-acme', 'Secret', 'secret')
  await h.seed.project('p-far', 'org-far', 'Far project', 'far')
  await h.seed.workspace('w-sales', 'p-sales', 'Default', 'default')
  await h.seed.workspace('w-support', 'p-support', 'Default', 'default')
  // Ed runs Sales, edits Support, and is not in Secret.
  await h.seed.projectGrant('p-sales', 'ed', 'admin')
  await h.seed.projectGrant('p-support', 'ed', 'member')
})

describe('approving an agent app for several projects', () => {
  it('lets a project member who is no organization admin approve the projects they are in', async () => {
    const res = await approve('ed', ['p-sales', 'p-support'], presetPermissions('project', 'read'))
    expect(res.status).toBe(201)
    const { existing, places } = await page('ed')
    expect(existing?.places).toEqual([
      { key: 'p:p-sales', name: 'Sales' },
      { key: 'p:p-support', name: 'Support' },
    ])
    expect(existing?.access).toBe('read')
    expect(places.filter((place) => place.key.startsWith('p:'))).toMatchObject([
      { key: 'p:p-sales', role: 'admin' },
      { key: 'p:p-support', role: 'editor' },
    ])
  })

  it('holds the grant to the lowest of their roles: an admin of one project gives no more than they could in the other', async () => {
    const full = presetPermissions('project', 'full')
    expect((await approve('ed', ['p-sales'], full)).status).toBe(201)
    const both = await approve('ed', ['p-sales', 'p-support'], full)
    expect(both.status).toBe(403)
    expect(((await both.json()) as { error: string }).error).toMatch(/^Your role can’t give /)
  })

  it.each([
    ['one they are not in', ['p-sales', 'p-secret']],
    ['another organization’s', ['p-sales', 'p-far']],
  ])('refuses the whole approval when a project is %s', async (_what, projectIds) => {
    const res = await approve('ed', projectIds, presetPermissions('project', 'read'))
    expect(res.status).toBe(403)
    expect((await page('ed')).existing).toBeNull()
  })

  it('gives an organization admin every project they name', async () => {
    const res = await approve(
      'olu',
      ['p-sales', 'p-support', 'p-secret'],
      presetPermissions('project', 'full'),
    )
    expect(res.status).toBe(201)
    expect((await page('olu')).existing).toMatchObject({ access: 'full' })
  })

  it('needs at least one project', async () => {
    expect((await approve('ed', [], presetPermissions('project', 'read'))).status).toBe(403)
  })
})
