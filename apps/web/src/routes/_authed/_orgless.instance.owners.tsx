import { createFileRoute } from '@tanstack/react-router'
import { pageHead, type DashboardPage } from '../../components/navigation/dashboard-page'
import { InstanceOwnersPage } from '../../components/instance-settings/instance-owners-page'

const page: DashboardPage = { kind: 'instance', page: 'owners' }

export const Route = createFileRoute('/_authed/_orgless/instance/owners')({
  staticData: { dashboardPage: page },
  head: () => pageHead(page),
  component: InstanceOwnersPage,
})
