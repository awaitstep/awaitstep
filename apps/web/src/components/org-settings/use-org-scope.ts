import { useOrgPlace } from '../../data/dashboard/place'
import type { OrgScope } from '../../types/dashboard/scope'

/** The org an org-settings page is in, as the shell resolved it; null only before it arrives. */
export function useOrgScope(org: string): OrgScope | null {
  return useOrgPlace(org)
}
