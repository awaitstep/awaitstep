import { createFileRoute } from '@tanstack/react-router'
import { pageHead, type DashboardPage } from '../../components/navigation/dashboard-page'
import { OrgNotificationsPage } from '../../components/org-settings/notifications/org-notifications-page'

const page: DashboardPage = { kind: 'org-settings', page: 'notifications' }

export const Route = createFileRoute('/_authed/$org/settings/notifications')({
  staticData: { dashboardPage: page },
  head: () => pageHead(page),
  component: OrgNotificationsRoute,
})

function OrgNotificationsRoute() {
  const { org } = Route.useParams()
  return <OrgNotificationsPage org={org} />
}
