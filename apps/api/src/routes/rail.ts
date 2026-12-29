import { Hono } from 'hono'
import type { RailMarkers } from '@awaitstep/ir'
import type { AppEnv } from '../types.js'

// The dashboard rail's markers, polled while it shows: the Inbox's unread
// count, whether What's new has something unseen, and whether to show
// the Assistant's button. What is behind them is
// read when it is opened (`/notifications`, `/releases`). Session only (the
// router); membership is in the statement itself.

export const rail = new Hono<AppEnv>()

rail.get('/', async (c) => {
  const id = c.req.query('organizationId')
  const slug = c.req.query('org')
  if (!id && !slug) {
    return c.json({ error: 'Missing organizationId (or org) query parameter' }, 400)
  }
  const markers: RailMarkers | null = await c.get('db').getRailMarkers(
    c.get('userId'),
    id ? { id } : { slug: slug! },
    c.get('releaseNotes').map((note) => note.id),
  )
  if (!markers) return c.json({ error: 'Not found' }, 404)
  return c.json(markers)
})
