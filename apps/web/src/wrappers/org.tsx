import { useRef } from 'react'
import { useOrgStore, type Organization } from '../stores/org-store'

interface OrgWrapperProps {
  organizations: Organization[]
}

function hydrateOrgStore(organizations: Organization[]) {
  const { activeOrganizationId, setActiveOrganization, setOrganizations, setAppReady } =
    useOrgStore.getState()
  if (organizations.length > 0) {
    setOrganizations(organizations)
    if (!activeOrganizationId || !organizations.some((o) => o.id === activeOrganizationId)) {
      setActiveOrganization(organizations[0].id)
    }
  }
  setAppReady(true)
}

/**
 * Hands the layout's organizations to the store the old client reads, again
 * each time the layout reads them. In between, one created on /dashboard is
 * added to the store itself.
 */
export default function OrgWrapper({ organizations }: OrgWrapperProps) {
  const hydrated = useRef<Organization[] | null>(null)
  if (hydrated.current !== organizations) {
    hydrateOrgStore(organizations)
    hydrated.current = organizations
  }
  return null
}
