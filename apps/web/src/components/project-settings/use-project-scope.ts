import { useProjectPlace } from '../../data/dashboard/place'
import type { ProjectSlugs } from '../../lib/dashboard-paths'
import type { OrgScope, ProjectScope } from '../../types/dashboard/scope'

/**
 * The org and project a project page is in, as the shell resolved them before
 * the page rendered; null only for the moment before that arrives.
 */
export function useProjectScope(
  slugs: ProjectSlugs,
): { org: OrgScope; project: ProjectScope } | null {
  return useProjectPlace(slugs)
}
