import { createFileRoute } from '@tanstack/react-router'
import { pageHead, type DashboardPage } from '../../components/navigation/dashboard-page'
import { OverviewBody } from '../../components/workflow-detail/overview-body'

const page: DashboardPage = { kind: 'item', page: 'overview' }

export const Route = createFileRoute(
  '/_authed/$org/$project/$workspace/workflows_/$id/_tabs/overview',
)({
  staticData: { dashboardPage: page },
  head: () => pageHead(page),
  component: OverviewBody,
})
