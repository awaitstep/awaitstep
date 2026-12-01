import type { ReleaseList } from '@awaitstep/ir'
import type { ReleaseFeed } from '../types/dashboard/inbox'
import { orgPath, orgSettingsPath } from './dashboard-paths'

/** What's new in one org: the API's notes, their links resolved to paths there. */
export function releaseFeed(org: string, { lastVisit, releases }: ReleaseList): ReleaseFeed {
  return {
    lastVisit,
    releases: releases.map(({ link, ...release }) => ({
      ...release,
      link: link && {
        label: link.label,
        href:
          typeof link.page === 'string'
            ? orgPath(org, link.page)
            : orgSettingsPath(org, link.page.settings),
      },
    })),
  }
}
