import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { DashboardProviders } from '../../components/navigation/dashboard-providers'
import { parseStep, validateWelcomeSearch } from '../../components/onboarding/onboarding-steps'
import { WelcomePage } from '../../components/onboarding/welcome-page'
import { welcomeNeeds } from '../../lib/auth-data'

// The first-run screens: a new account's name, then any invitations waiting,
// then the install's own setup for whoever owns it.
// The signed-in layout sends new accounts here. Client-only, like the dashboard.
export const Route = createFileRoute('/_authed/welcome')({
  ssr: false,
  validateSearch: validateWelcomeSearch,
  head: () => ({ meta: [{ title: 'Welcome · AwaitStep' }] }),
  component: WelcomeRoute,
})

const authed = getRouteApi('/_authed')

function WelcomeRoute() {
  const search = Route.useSearch()
  const needs = welcomeNeeds(authed.useLoaderData())
  return (
    <DashboardProviders>
      <WelcomePage step={parseStep(search.step)} next={search.next} needs={needs} />
    </DashboardProviders>
  )
}
