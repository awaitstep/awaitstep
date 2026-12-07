import { beforeEach, describe, expect, it } from 'vitest'
import type { RailMarkers, ReleaseList, ReleaseNote, ReleaseNoteLink } from '@awaitstep/ir'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// The rail's one read, and what opens behind it (What's new), on a real database.

const note = (id: string, page: ReleaseNoteLink['page'] = 'audit'): ReleaseNote => ({
  id,
  kind: 'feature',
  tag: 'new',
  date: '2026-11-01T12:00:00.000Z',
  title: id,
  body: 'What changed.',
  link: { label: 'Open', page },
})
const NOTES = [note('rel_a'), note('rel_b', 'connections')]

describe('the rail', () => {
  let h: SqliteApp
  beforeEach(async () => {
    h = createSqliteApp({ releaseNotes: NOTES })
    await seedAcme(h)
  })

  const rail = async (as: string): Promise<RailMarkers> => {
    const res = await h.app.request('/api/rail?org=acme', h.as(as))
    expect(res.status).toBe(200)
    return res.json()
  }
  const read = (as: string, seen: string[]) =>
    h.app.request('/api/releases/visit', h.as(as, h.json({ seen }, 'PUT')))
  const opened = async (as: string): Promise<ReleaseList> =>
    (await h.app.request('/api/releases', h.as(as))).json()

  it('answers the two markers and nothing else', async () => {
    expect(await rail('u-ama')).toEqual({ unread: 0, whatsNew: true })
  })

  it('counts what the person has not read, each their own', async () => {
    await h.app.request(
      '/api/workspaces/ws-sales/access-requests',
      h.as('u-eve', { method: 'POST' }),
    )
    expect((await rail('u-ama')).unread).toBe(1)
    expect((await rail('u-ben')).unread).toBe(0)
    // Ama is in Globex too: nothing is unread there.
    const globex = await h.app.request('/api/rail?org=globex', h.as('u-ama'))
    expect((await globex.json()).unread).toBe(0)
    await h.app.request('/api/notifications/read-all?org=acme', h.as('u-ama', { method: 'POST' }))
    expect((await rail('u-ama')).unread).toBe(0)
  })

  it('shows the dot until every note is seen, for that person only', async () => {
    expect(await (await read('u-ama', ['rel_a'])).json()).toEqual({ whatsNew: true })
    expect((await rail('u-ama')).whatsNew).toBe(true)
    expect(await (await read('u-ama', ['rel_a', 'rel_b'])).json()).toEqual({ whatsNew: false })
    expect((await rail('u-ama')).whatsNew).toBe(false)
    expect((await rail('u-ben')).whatsNew).toBe(true)
  })

  it('stores only ids of notes there are', async () => {
    expect((await read('u-ama', ['rel_a', 'made-up', '\u0000'])).status).toBe(200)
    expect((await h.adapter.getReleaseVisit('u-ama'))!.seenIds).toEqual(['rel_a'])
  })

  it('sends a short or fixes note that has no link, with its lists, and no link', async () => {
    const { link: _link, ...bare } = note('rel_fix')
    const fixes: ReleaseNote = {
      ...bare,
      kind: 'fixes',
      tag: 'fixed',
      sections: [{ heading: 'Fixes', items: ['Saves no longer drop a file.'] }],
    }
    h = createSqliteApp({ releaseNotes: [fixes] })
    await seedAcme(h)
    const [item] = (await opened('u-ama')).releases
    expect(item).toEqual({ ...fixes, fresh: true })
    expect(item).not.toHaveProperty('link')
  })

  it('has no dot when there are no notes', async () => {
    h = createSqliteApp({ releaseNotes: [] })
    await seedAcme(h)
    expect((await rail('u-ama')).whatsNew).toBe(false)
  })

  it('refuses an organization the person is not in, and a request naming none', async () => {
    expect((await h.app.request('/api/rail?org=nowhere', h.as('u-ama'))).status).toBe(404)
    expect((await h.app.request('/api/rail?org=globex', h.as('u-ben'))).status).toBe(404)
    expect((await h.app.request('/api/rail', h.as('u-ama'))).status).toBe(400)
    expect((await h.app.request('/api/rail?org=acme')).status).toBe(401)
  })

  it('opens What’s new with the notes the person has not seen marked', async () => {
    expect(await opened('u-ama')).toEqual({
      lastVisit: null,
      releases: NOTES.map((n) => ({ ...n, fresh: true })),
    })
    await read('u-ama', ['rel_a', 'rel_a'])
    const list = await opened('u-ama')
    expect(list.lastVisit).toEqual(expect.any(String))
    expect(list.releases.map((r) => [r.id, r.fresh])).toEqual([
      ['rel_a', false],
      ['rel_b', true],
    ])
    expect((await read('u-ama', [''])).status).toBe(422)
  })

  it('keeps a note but not its link when the instance switches the page off', async () => {
    h = createSqliteApp({ releaseNotes: NOTES, disabledFeatures: ['connections.ui'] })
    await seedAcme(h)
    const { releases } = await opened('u-ama')
    expect(releases.map((r) => [r.id, r.link?.page])).toEqual([
      ['rel_a', 'audit'],
      ['rel_b', undefined],
    ])
  })

  it('shows an extension’s notes beside the app’s', async () => {
    h = createSqliteApp({
      releaseNotes: NOTES,
      withDatabase: () => [{ id: 'extra', releaseNotes: [note('rel_ext')] }],
    })
    await seedAcme(h)
    expect((await opened('u-ama')).releases.map((r) => r.id)).toContain('rel_ext')
    await read('u-ama', ['rel_a', 'rel_b'])
    expect((await rail('u-ama')).whatsNew).toBe(true)
  })
})
