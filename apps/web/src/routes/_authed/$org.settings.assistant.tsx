import { createFileRoute } from '@tanstack/react-router'
import { OrgAssistantPage } from '../../components/assistant/org-assistant-page'
import { pageHead, type DashboardPage } from '../../components/navigation/dashboard-page'
import { disabledIn } from '../../lib/feature-switches'

const page: DashboardPage = { kind: 'org-settings', page: 'assistant' }

export const Route = createFileRoute('/_authed/$org/settings/assistant')({
  staticData: { dashboardPage: page },
  head: ({ matches }) => pageHead(page, disabledIn(matches)),
  component: OrgAssistantRoute,
})

function OrgAssistantRoute() {
  const { org } = Route.useParams()
  return <OrgAssistantPage org={org} />
}
