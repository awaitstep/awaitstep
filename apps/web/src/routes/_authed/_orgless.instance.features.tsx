import { createFileRoute } from '@tanstack/react-router'
import { pageHead, type DashboardPage } from '../../components/navigation/dashboard-page'
import { InstanceFeaturesPage } from '../../components/instance-settings/instance-features-page'

const page: DashboardPage = { kind: 'instance', page: 'features' }

export const Route = createFileRoute('/_authed/_orgless/instance/features')({
  staticData: { dashboardPage: page },
  head: () => pageHead(page),
  component: InstanceFeaturesPage,
})
