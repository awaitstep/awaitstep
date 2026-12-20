import { PageBody } from '../shell/page-intro'
import { AccountHeader } from './account-header'
import { ConnectedAppsSection } from './connected-apps-section'

/** `/account/apps` (`AccountApps`): the agent apps you connected. */
export function ConnectedAppsPage() {
  return (
    <PageBody>
      <AccountHeader page="apps" />
      <ConnectedAppsSection />
    </PageBody>
  )
}
