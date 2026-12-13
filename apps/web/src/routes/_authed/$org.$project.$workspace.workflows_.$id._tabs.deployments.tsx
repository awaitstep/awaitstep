import { createFileRoute } from '@tanstack/react-router'
import { pageHead, type DashboardPage } from '../../components/navigation/dashboard-page'
import { DeploymentsTab } from '../../components/workflow-detail/deployments-tab'

const page: DashboardPage = { kind: 'item', page: 'deployments' }

export const Route = createFileRoute(
  '/_authed/$org/$project/$workspace/workflows_/$id/_tabs/deployments',
)({
  staticData: { dashboardPage: page },
  head: () => pageHead(page),
  component: DeploymentsTab,
})
