import { useSwitchOrg } from '../../data/dashboard/session'
import { dashboardPath, orgPath, withNewDialog } from '../../lib/dashboard-paths'
import { useGoTo } from './router-shell-link'
import { useUrlSlugs } from './use-url-slugs'

/** Opening another organization, and starting a new one. */
export function useOrgActions(currentSlug: string) {
  const switchOrg = useSwitchOrg()
  const goTo = useGoTo()
  // A page with no org in its URL (your account) is framed by `currentSlug`.
  const hereSlug = useUrlSlugs().org ?? currentSlug

  function openOrg(slug: string) {
    if (slug === hereSlug) return
    // Not awaited: opening the org only records it as the last one (first on
    // /dashboard next time). The org page resolves its own scope from the
    // URL, so a failure there — say, you were just removed — shows as its
    // "We can't find that organization", not as a stuck switcher.
    switchOrg.mutate(slug)
    goTo(orgPath(slug))
  }

  // New organization opens its dialog on /dashboard.
  function newOrg() {
    goTo(withNewDialog(dashboardPath(), 'org'))
  }

  return { openOrg, newOrg }
}
