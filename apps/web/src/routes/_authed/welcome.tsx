import { createFileRoute } from '@tanstack/react-router'
import { DashboardProviders } from '../../components/navigation/dashboard-providers'
import { parseStep, validateWelcomeSearch } from '../../components/onboarding/onboarding-steps'
import { WelcomePage } from '../../components/onboarding/welcome-page'

// The first-run screens: a new account's name, then any invitations waiting.
// The signed-in layout sends new accounts here. Client-only, like the dashboard.
export const Route = createFileRoute('/_authed/welcome')({
  ssr: false,
  validateSearch: validateWelcomeSearch,
  head: () => ({ meta: [{ title: 'Welcome · AwaitStep' }] }),
  component: WelcomeRoute,
})

function WelcomeRoute() {
  const search = Route.useSearch()
  return (
    <DashboardProviders>
      <WelcomePage step={parseStep(search.step)} next={search.next} />
    </DashboardProviders>
  )
}
