import { usePlace } from '../../data/dashboard/place'
import { useScope } from '../../data/dashboard/workspaces'
import type { ScopeSlugs } from '../../types/dashboard/scope'

/**
 * Asks again what the viewer may do here when the shell's answer has gone
 * stale. The shell mounts one per page (keyed by its path), so opening
 * another page of the same place still notices a role or lock that changed.
 * It reads the shell's own query: a fresh answer costs no request.
 */
export function ScopeRecheck({ slugs }: { slugs: ScopeSlugs }) {
  useScope(slugs)
  return null
}

/**
 * The same check for something that opens on a page without changing its
 * path, a dialog that offers what the viewer may do: mounted while it is open.
 */
export function PlaceRecheck() {
  const place = usePlace()
  if (!place) return null
  const slugs = {
    org: place.org.org.slug,
    project: place.project?.project.slug,
    workspace: place.workspace?.workspace.slug,
  }
  return <ScopeRecheck slugs={slugs} />
}
