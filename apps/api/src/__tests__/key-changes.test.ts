import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { useExtensionHooks } from '../lib/extension-hooks.js'
import { hashApiKey } from '../lib/api-key-hash.js'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// Editing and regenerating a key (sc-254) through the real API on a real
// database. Ama owns Acme, Ben is its admin, Dan a member of Project 101.

const ORG = 'org=acme'
const DAY_MS = 86_400_000
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString()

interface Made {
  id: string
  key: string
  keyPrefix: string
  keySuffix: string
  permissions: Record<string, string[]>
  expiresAt: string | null
}

describe('changing a key', () => {
  let h: SqliteApp
  let made: Made

  const send = (who: string, path: string, body: unknown, method = 'POST') =>
    h.app.request(`/api${path}`, h.as(who, h.json(body, method)))
  const withKey = async (key: string, path = `/projects?${ORG}`) => {
    const res = await h.app.request(`/api${path}`, { headers: { Authorization: `Bearer ${key}` } })
    return res.status
  }
  const edit = (who: string, body: Record<string, unknown>, seen: Partial<Made> = {}) =>
    send(
      who,
      `/api-keys/${made.id}?${ORG}`,
      {
        ...body,
        seen: { permissions: made.permissions, expiresAt: made.expiresAt, ...seen },
      },
      'PATCH',
    )
  const regenerate = (who: string, body: Record<string, unknown> = {}) =>
    send(who, `/api-keys/${made.id}/regenerate?${ORG}`, {
      seen: `${made.keyPrefix}…${made.keySuffix}`,
      ...body,
    })
  const row = async () =>
    (await h.db.select().from(h.schema.apiKeys).where(eq(h.schema.apiKeys.id, made.id)))[0]!
  const expire = () =>
    h.db
      .update(h.schema.apiKeys)
      .set({ expiresAt: inDays(-1) })
      .where(eq(h.schema.apiKeys.id, made.id))

  beforeEach(async () => {
    h = createSqliteApp()
    await seedAcme(h)
    const res = await send('u-ama', `/api-keys?${ORG}`, {
      name: 'CI deploys',
      level: 'organization',
      permissions: { projects: ['read'] },
      expiresAt: inDays(3),
    })
    expect(res.status).toBe(201)
    made = await res.json()
  })
  afterEach(() => useExtensionHooks([]))

  it('edits permissions and expiry, and the same key works with them at once', async () => {
    expect(await withKey(made.key, `/members?${ORG}`)).toBe(403)
    const expiresAt = inDays(30)
    const res = await edit('u-ama', {
      permissions: { projects: ['read'], members: ['read'] },
      expiresAt,
    })
    expect(res.status).toBe(200)
    expect(await withKey(made.key, `/members?${ORG}`)).toBe(200)
    expect(await row()).toMatchObject({ expiresAt, createdBy: 'u-ama' })
  })

  it('lets someone else take permissions away and move the expiry, never add', async () => {
    const adds = await edit('u-ben', { permissions: { projects: ['read'], members: ['read'] } })
    expect(adds.status).toBe(403)
    expect(await withKey(made.key, `/members?${ORG}`)).toBe(403)

    await edit('u-ama', { permissions: { projects: ['read'], audit: ['read'] } })
    const seen = { permissions: { projects: ['read'], audit: ['read'] } }
    const takes = await edit('u-ben', { permissions: { audit: ['read'] }, expiresAt: null }, seen)
    expect(takes.status).toBe(200)
    expect(await row()).toMatchObject({
      permissions: '{"audit":["read"]}',
      expiresAt: null,
      createdBy: 'u-ama',
    })
  })

  it('keeps an expiry to the millisecond', async () => {
    const expiresAt = inDays(9)
    const res = await edit('u-ama', { expiresAt: expiresAt.replace('Z', '456Z') })
    expect(res.status).toBe(200)
    expect((await row()).expiresAt).toBe(expiresAt)
  })

  it('leaves the expiry alone when only permissions are sent', async () => {
    expect((await edit('u-ama', { permissions: { audit: ['read'] } })).status).toBe(200)
    expect((await row()).expiresAt).toBe(made.expiresAt)
    expect(await withKey(made.key)).toBe(403)
  })

  it.each([
    ['nothing to change', {}, 422],
    ['no permission left', { permissions: {} }, 422],
    ['a permission this level has not', { permissions: { workflows: ['run'] } }, 422],
    ['an expiry in the past', { expiresAt: inDays(-1) }, 422],
  ])('refuses an edit with %s', async (_what, body, status) => {
    expect((await edit('u-ama', body)).status).toBe(status)
    expect((await row()).permissions).toBe('{"projects":["read"]}')
  })

  it('refuses an edit made from an old view of the key', async () => {
    expect((await edit('u-ben', { expiresAt: null })).status).toBe(200)
    const stale = await edit('u-ama', { permissions: { audit: ['read'] } })
    expect(stale.status).toBe(409)
    expect((await stale.json()).error).toContain('changed since you opened it')
    expect(await row()).toMatchObject({ expiresAt: null, permissions: '{"projects":["read"]}' })
  })

  it('regenerates: a new secret with the same access, the old one refused, held by the caller', async () => {
    const res = await regenerate('u-ben')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual(['id', 'key', 'level', 'name', 'permissions'])
    expect(body).toMatchObject({ id: made.id, name: 'CI deploys', permissions: made.permissions })
    expect(await withKey(made.key)).toBe(401)
    expect(await withKey(body.key)).toBe(200)
    expect(await row()).toMatchObject({ createdBy: 'u-ben', expiresAt: made.expiresAt })
  })

  it('refuses to regenerate a key someone else regenerated meanwhile', async () => {
    const { key } = await (await regenerate('u-ben')).json()
    expect((await regenerate('u-ama')).status).toBe(409)
    expect(await withKey(key)).toBe(200)
  })

  it('regenerates an expired key only with a new expiry, and never edits one', async () => {
    await expire()
    const { expiresAt } = await row()
    expect((await edit('u-ama', { expiresAt: inDays(5) }, { expiresAt })).status).toBe(409)
    expect((await regenerate('u-ama')).status).toBe(422)
    const res = await regenerate('u-ama', { expiresAt: null })
    expect(res.status).toBe(200)
    expect(await withKey((await res.json()).key)).toBe(200)
  })

  it('is refused to someone who doesn’t manage keys there, and to a key', async () => {
    expect((await edit('u-dan', { expiresAt: null })).status).toBe(403)
    expect((await regenerate('u-dan')).status).toBe(403)
    const byKey = await h.app.request(`/api/api-keys/${made.id}/regenerate?${ORG}`, {
      ...h.json({ seen: 'x' }),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${made.key}` },
    })
    expect(byKey.status).toBe(403)
    expect(await withKey(made.key)).toBe(200)
  })

  it('finds no key at a place it doesn’t live', async () => {
    const elsewhere = await send(
      'u-ama',
      `/api-keys/${made.id}/regenerate?${ORG}&project=project-101`,
      { seen: `${made.keyPrefix}…${made.keySuffix}` },
    )
    expect(elsewhere.status).toBe(404)
  })

  it('has whatever remembers keys forget the old secret, after each change', async () => {
    const forgotten: string[] = []
    useExtensionHooks([
      {
        id: 'cache',
        hooks: {
          apiKeyRevoked: async ({ keyHash }) => {
            forgotten.push(keyHash)
          },
        },
      },
    ])
    await edit('u-ama', { permissions: { audit: ['read'] } })
    await regenerate('u-ama')
    const old = await hashApiKey(made.key)
    expect(forgotten).toEqual([old, old])
  })

  it('logs who edited and regenerated which key, never the secret', async () => {
    await edit('u-ben', { expiresAt: null })
    const { key } = await (await regenerate('u-ben', { expiresAt: '2099-01-03T10:00:00Z' })).json()
    const res = await h.app.request(`/api/audit-events?${ORG}`, h.as('u-ama'))
    const { data } = await res.json()
    expect(
      data.slice(0, 2).map((e: Record<string, string>) => [e.event, e.actor, e.target, e.detail]),
    ).toEqual([
      [
        'api_key.regenerate',
        'Ben Okoro',
        'CI deploys',
        'Was Ama Mensah’s · Expires Jan 3, 2099 · read on Projects · Dashboard',
      ],
      ['api_key.update', 'Ben Okoro', 'CI deploys', 'Never expires · read on Projects · Dashboard'],
    ])
    expect(JSON.stringify(data)).not.toContain(key)
  })
})
