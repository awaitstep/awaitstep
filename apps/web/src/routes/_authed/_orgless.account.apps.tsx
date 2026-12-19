import { createFileRoute } from '@tanstack/react-router'
import { pageHead, type DashboardPage } from '../../components/navigation/dashboard-page'
import { ConnectedAppsPage } from '../../components/account-pages/connected-apps-page'

const page: DashboardPage = { kind: 'account', page: 'apps' }

export const Route = createFileRoute('/_authed/_orgless/account/apps')({
  staticData: { dashboardPage: page },
  head: () => pageHead(page),
  component: ConnectedAppsPage,
})
