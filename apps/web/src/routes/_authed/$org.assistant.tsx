import { createFileRoute } from '@tanstack/react-router'
import { AssistantPage } from '../../components/assistant/assistant-page'
import { pageHead, type DashboardPage } from '../../components/navigation/dashboard-page'

const page: DashboardPage = { kind: 'org', page: 'assistant' }

export const Route = createFileRoute('/_authed/$org/assistant')({
  staticData: { dashboardPage: page },
  head: () => pageHead(page),
  validateSearch: (search: Record<string, unknown>) => ({
    chat: typeof search.chat === 'string' && search.chat ? search.chat : undefined,
  }),
  component: OrgAssistantRoute,
})

function OrgAssistantRoute() {
  const { org } = Route.useParams()
  const { chat } = Route.useSearch()
  const navigate = Route.useNavigate()

  function handleChatChange(chatId: string | null) {
    void navigate({ search: (prev) => ({ ...prev, chat: chatId ?? undefined }), replace: true })
  }

  return <AssistantPage key={org} org={org} chatId={chat ?? null} onChatChange={handleChatChange} />
}
