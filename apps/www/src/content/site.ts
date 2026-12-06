/** Where things live: the site, the dashboard, the repository and the docs. */

const SITE_URL = 'https://awaitstep.dev'

/** Whether this build is the production site; staging and preview builds stay out of search. */
export function isProductionSite(site: URL | undefined): boolean {
  return site?.origin === SITE_URL
}
export const APP_URL = 'https://app.awaitstep.dev'
export const REPO_URL = 'https://github.com/awaitstep/awaitstep'
export const DOCS_URL = 'https://docs.awaitstep.dev'
export const INSTALL_URL = `${DOCS_URL}/installation/docker-compose`
export const RELEASES_URL = `${REPO_URL}/releases`
export const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`

/** The footer's closing line on pages that do not set their own. */
export const DEFAULT_CLOSING = 'Get the slow work out of your app.'

export const NOT_FOUND_PAGE = {
  title: 'Page not found | AwaitStep',
  description: 'There is no page at this address.',
  heading: 'Page not found',
  line: 'There is no page at this address. It may have moved, or the link has a typo.',
  homeLabel: 'Go to the home page',
}
