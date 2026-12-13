import { Hono } from 'hono'
import { z } from 'zod'
import type { OssFeature, RailMarkers, ReleaseItem, ReleaseList, ReleaseNote } from '@awaitstep/ir'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'

// What's new (B8): the notes of this build, read when the sheet opens. What
// the database keeps is when each person last looked and which notes they
// saw, so "New to you" follows them across devices, and a note shipped in a
// later upgrade is new however it is dated. Session only (the router).

const visitSchema = z.object({
  seen: z.array(z.string().min(1).max(100)).max(500),
})

/** A note without its link when the instance switches its page off. */
function itemOf(
  { link, ...note }: ReleaseNote,
  disabled: ReadonlySet<OssFeature>,
  fresh: boolean,
): ReleaseItem {
  const linked = link && !(link.page === 'connections' && disabled.has('connections.ui'))
  return { ...note, ...(linked && { link }), fresh }
}

export const releases = new Hono<AppEnv>()

releases.get('/', async (c) => {
  const visit = await c.get('db').getReleaseVisit(c.get('userId'))
  const seen = new Set(visit?.seenIds)
  const disabled = c.get('disabledFeatures')
  const list: ReleaseList = {
    lastVisit: visit?.seenAt ?? null,
    releases: c.get('releaseNotes').map((note) => itemOf(note, disabled, !seen.has(note.id))),
  }
  return c.json(list)
})

/** Closing What's new: now, and the ids of the notes it showed. Answers what the rail's dot becomes. */
releases.put('/visit', zValidator('json', visitSchema), async (c) => {
  const ids = c.get('releaseNotes').map((note) => note.id)
  const named = new Set(c.req.valid('json').seen)
  // Only this build's notes are kept: nothing else a request names is stored.
  const seen = ids.filter((id) => named.has(id))
  await c.get('db').setReleaseVisit(c.get('userId'), new Date().toISOString(), seen)
  const marker: Pick<RailMarkers, 'whatsNew'> = { whatsNew: seen.length < ids.length }
  return c.json(marker)
})
