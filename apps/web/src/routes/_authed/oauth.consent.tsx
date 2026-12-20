import { createFileRoute } from '@tanstack/react-router'
import { OAuthConsent } from '../../components/oauth/oauth-consent'
import { readOAuthRequest } from '../../components/oauth/consent-choice'

// Where an agent app's authorization asks the signed-in person what it may reach.
// The search is the provider's signed request: passed through untouched.
export const Route = createFileRoute('/_authed/oauth/consent')({
  head: () => ({ meta: [{ title: 'Allow access | AwaitStep' }] }),
  validateSearch: (search: Record<string, unknown>) => search,
  component: ConsentRoute,
})

function ConsentRoute() {
  const { clientId, ...rest } = readOAuthRequest(Route.useSearch())
  if (!clientId) return <p className="p-6 text-sm text-muted-foreground">Missing client.</p>
  return <OAuthConsent request={{ ...rest, clientId }} />
}
