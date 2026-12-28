import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { DashboardProviders } from '../../components/navigation/dashboard-providers'
import { validateWelcomeSearch } from '../../components/onboarding/onboarding-steps'
import { WelcomePage } from '../../components/onboarding/welcome-page'
import { welcomeNeeds } from '../../lib/auth-data'

// The first-run screens: a second step where the install requires one, any
// invites waiting, the names, the install's own setup for whoever owns it, then
// Steppy for someone who started a project.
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
  const data = authed.useLoaderData()
  return (
    <DashboardProviders>
      <WelcomePage
        next={search.next}
        project={search.project}
        inOrganization={data.organizations.length > 0}
        needs={welcomeNeeds(data)}
      />
    </DashboardProviders>
  )
}
