import { createFileRoute } from '@tanstack/react-router'
import { pageHead, type DashboardPage } from '../../components/navigation/dashboard-page'
import { RunsTab } from '../../components/workflow-detail/runs-tab'

const page: DashboardPage = { kind: 'item', page: 'runs' }

export const Route = createFileRoute(
  '/_authed/$org/$project/$workspace/workflows_/$id/_tabs/runs/',
)({
  staticData: { dashboardPage: page },
  head: () => pageHead(page),
  component: RunsTab,
})
