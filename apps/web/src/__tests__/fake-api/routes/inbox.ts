import type { ReleaseNote } from '@awaitstep/ir'
import { inboxPage } from '../../fixtures/api/inbox'
import { apiError } from '../responses'
import type { FakeApiContext, FakeRequest, RouteTable } from '../types'

const RELEASES: ReleaseNote[] = ['rel_audit', 'rel_lock'].map((id) => ({
  id,
  kind: 'feature',
  tag: 'improved',
  date: '2026-10-28T12:00:00.000Z',
  title: id,
  body: 'What changed.',
  link: { label: 'Open audit log', page: 'audit' },
}))

const visitOf = (api: FakeApiContext) =>
  api.data.seed.releaseVisits.find((v) => v.userId === api.viewer)

const unseen = (api: FakeApiContext) =>
  RELEASES.filter((note) => !visitOf(api)?.seenIds.includes(note.id))

/** The Inbox and What's new: the rail's markers, the lists, and the visit. */
export function inboxRoutes(api: FakeApiContext): RouteTable {
  const page = (req: FakeRequest) => {
    const org = api.data.seed.orgs.find((o) => o.slug === req.query.org)
    return org ? inboxPage(api.data.seed, org.id, api.viewer) : null
  }
  return {
    'GET /notifications': (req: FakeRequest) => page(req) ?? apiError(404, 'Not found'),
    'GET /rail': (req: FakeRequest) => {
      const answer = page(req)
      return answer
        ? { unread: answer.counts.unread, whatsNew: unseen(api).length > 0 }
        : apiError(404, 'Not found')
    },
    'POST /notifications/:id/read': { ok: true },
    'POST /notifications/read-all': { updated: 0 },
    'POST /access-requests/:id/approve': { ok: true, alreadyEditing: false },
    'POST /access-requests/:id/decline': { ok: true, alreadyEditing: false },
    'GET /releases': () => ({
      lastVisit: visitOf(api)?.at ?? null,
      releases: RELEASES.map((note) => ({ ...note, fresh: unseen(api).includes(note) })),
    }),
    'PUT /releases/visit': (req: FakeRequest) => {
      const { seen } = req.body as { seen: string[] }
      return { whatsNew: RELEASES.some((note) => !seen.includes(note.id)) }
    },
  }
}
