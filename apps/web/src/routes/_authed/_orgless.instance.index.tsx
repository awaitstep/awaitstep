import { createFileRoute } from '@tanstack/react-router'
import { pageHead, type DashboardPage } from '../../components/navigation/dashboard-page'
import { InstanceGeneralPage } from '../../components/instance-settings/instance-general-page'

const page: DashboardPage = { kind: 'instance', page: 'general' }

export const Route = createFileRoute('/_authed/_orgless/instance/')({
  staticData: { dashboardPage: page },
  head: () => pageHead(page),
  component: InstanceGeneralPage,
})
