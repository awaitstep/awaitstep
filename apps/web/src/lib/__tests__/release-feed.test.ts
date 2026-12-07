import { describe, expect, it } from 'vitest'
import type { ReleaseItem } from '@awaitstep/ir'
import { releaseFeed } from '../release-feed'

const NOTE: ReleaseItem = {
  id: 'n',
  kind: 'feature',
  tag: 'new',
  date: '2026-10-20T15:00:00.000Z',
  title: 'T',
  body: 'B',
  link: { label: 'Keys', page: { settings: 'members' } },
  fresh: true,
}

describe('releaseFeed', () => {
  it('keeps links in the org, and a note without one', () => {
    const feed = releaseFeed('acme', {
      lastVisit: null,
      releases: [
        NOTE,
        { ...NOTE, id: 'm', link: { label: 'Audit', page: 'audit' } },
        { ...NOTE, id: 'o', link: undefined, fresh: false },
      ],
    })
    expect(feed.releases.map((r) => r.link?.href)).toEqual([
      '/acme/settings/members',
      '/acme/audit',
      undefined,
    ])
    expect(feed.releases.map((r) => r.fresh)).toEqual([true, true, false])
  })

  it('points a screenshot at the web app’s own copy, and leaves it out when there is none', () => {
    const feed = releaseFeed('acme', {
      lastVisit: null,
      releases: [{ ...NOTE, image: { file: 'joins.webp', alt: 'Two joins' } }, NOTE],
    })
    expect(feed.releases.map((r) => r.image)).toEqual([
      { src: '/whats-new/joins.webp', alt: 'Two joins' },
      undefined,
    ])
  })
})
