import type { ReleaseList } from '@awaitstep/ir'
import type { ReleaseFeed } from '../types/dashboard/inbox'
import { orgPath, orgSettingsPath } from './dashboard-paths'

/** Where the web app serves the notes' screenshots (`apps/web/public/whats-new/`). */
export const RELEASE_IMAGES_PATH = '/whats-new/'

/** What's new in one org: the API's notes, their links resolved to paths there. */
export function releaseFeed(org: string, { lastVisit, releases }: ReleaseList): ReleaseFeed {
  return {
    lastVisit,
    releases: releases.map(({ link, image, ...release }) => ({
      ...release,
      ...(image && { image: { src: `${RELEASE_IMAGES_PATH}${image.file}`, alt: image.alt } }),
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
