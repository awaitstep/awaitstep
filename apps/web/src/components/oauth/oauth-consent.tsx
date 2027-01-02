import { failureText } from '../../lib/action-toast'
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useOrgs } from '../../data/dashboard/session'
import { handleSignOut } from '../../lib/auth-client'
import { useAuthStore } from '../../stores/auth-store'
import { AuthLayout } from '../shell/auth-layout'
import { Avatar } from '../ui/avatar'
import { Button } from '../ui/button'
import { LoadError } from '../ui/load-error'
import { isRequestExpired, lacksProjects, startOf, type OAuthRequestInfo } from './consent-choice'
import { ConsentForm } from './consent-form'
import { ConsentSkeleton } from './consent-skeleton'
import {
  AllowedView,
  DeniedView,
  ExpiredView,
  NowhereView,
  NoOrganizationView,
  type GrantSummary,
} from './consent-outcome'
import { OrgSwitch } from './consent-place-picker'
import {
  answerConsent,
  createGrant,
  fetchClientName,
  fetchConsentPage,
  signedOAuthQuery,
  type GrantChoice,
} from './grant-request'

type Outcome = { view: 'allowed'; summary: GrantSummary } | { view: 'denied' } | { view: 'expired' }

interface OAuthConsentProps {
  request: OAuthRequestInfo & { clientId: string }
}

/**
 * The page an agent app's authorization opens: who is signed in, then the
 * consent form, or why there is nothing to give. Approving makes the grant,
 * then answers the authorization, which sends the browser back to the app.
 */
export function OAuthConsent({ request }: OAuthConsentProps) {
  const user = useAuthStore((s) => s.user)
  const orgs = useOrgs()
  const [orgChoice, setOrgChoice] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(() =>
    isRequestExpired(request, Date.now()) ? { view: 'expired' } : null,
  )
  const org = orgs.data?.find((o) => o.slug === orgChoice) ?? orgs.data?.[0] ?? null
  const clientName = useQuery({
    queryKey: ['oauth-client', request.clientId],
    queryFn: () => fetchClientName(request.clientId),
  })
  const page = useQuery({
    queryKey: ['oauth-consent-page', org?.slug, request.clientId],
    queryFn: () => fetchConsentPage(org?.slug ?? '', request.clientId),
    enabled: !!org && !outcome,
  })
  const app = clientName.data ?? 'This app'

  const allow = useMutation({
    mutationFn: async ({ choice }: { choice: GrantChoice; summary: GrantSummary }) => {
      await createGrant(choice, { id: request.clientId, name: clientName.data ?? null })
      return answerConsent(true)
    },
    onSuccess: (url, { summary }) => leave({ view: 'allowed', summary }, url),
    onError: expireIfOld,
  })
  const deny = useMutation({
    mutationFn: () => answerConsent(false),
    onSuccess: (url) => leave({ view: 'denied' }, url),
    onError: expireIfOld,
  })

  function leave(next: Outcome, url: string) {
    setOutcome(next)
    window.location.assign(url)
  }
  /** Past its time, any answer fails the same way: say so rather than show the error. */
  function expireIfOld() {
    if (isRequestExpired(request, Date.now())) setOutcome({ view: 'expired' })
  }
  function handleAllow(choice: GrantChoice, summary: GrantSummary) {
    if (isRequestExpired(request, Date.now())) {
      setOutcome({ view: 'expired' })
      return
    }
    allow.mutate({ choice, summary })
  }
  function handleDeny() {
    if (isRequestExpired(request, Date.now())) {
      setOutcome({ view: 'expired' })
      return
    }
    deny.mutate()
  }
  function handleSwitchAccount() {
    void handleSignOut(`/oauth/sign-in?${signedOAuthQuery()}`)
  }
  function handleRetry() {
    void orgs.refetch()
    void page.refetch()
  }

  function body() {
    if (outcome?.view === 'expired') return <ExpiredView app={app} />
    if (outcome?.view === 'denied') return <DeniedView app={app} />
    if (outcome?.view === 'allowed') return <AllowedView app={app} summary={outcome.summary} />
    if (orgs.isError || page.isError) {
      return (
        <LoadError
          title="Couldn’t load this page"
          detail="Nothing was shared. Try again, or connect again from the app."
          onRetry={handleRetry}
          retrying={orgs.isFetching || page.isFetching}
        />
      )
    }
    if (orgs.data?.length === 0) {
      return (
        <NoOrganizationView
          app={app}
          actions={
            <Button size="lg" className="flex-1" onClick={handleDeny} disabled={deny.isPending}>
              Go back to {app}
            </Button>
          }
        />
      )
    }
    if (!org || !page.data || clientName.isPending) {
      return <ConsentSkeleton />
    }
    const start = startOf(page.data, request.asked)
    if (!start) {
      return (
        <NowhereView
          app={app}
          org={org.name}
          noProjects={lacksProjects(page.data)}
          actions={
            <>
              <OrgSwitch org={org} orgs={orgs.data ?? []} onOrgChange={setOrgChoice} wide />
              <Button size="lg" className="flex-1" onClick={handleDeny} disabled={deny.isPending}>
                Go back to {app}
              </Button>
            </>
          }
        />
      )
    }
    return (
      <ConsentForm
        key={org.slug}
        app={app}
        returnHost={request.returnHost}
        org={org}
        orgs={orgs.data ?? []}
        onOrgChange={setOrgChoice}
        page={page.data}
        start={start}
        asked={request.asked}
        busy={allow.isPending || deny.isPending}
        failure={failureText(allow.error ?? deny.error, 'Couldn’t send your answer.') ?? null}
        onAllow={handleAllow}
        onDeny={handleDeny}
      />
    )
  }

  return (
    <AuthLayout
      brand={false}
      account={
        user && (
          <span className="flex items-center gap-2.5 text-muted-foreground">
            <Avatar name={user.name} email={user.email} size="sm" />
            <span className="hidden sm:inline">{user.email}</span>
            <Button variant="link" size="sm" className="h-auto px-0" onClick={handleSwitchAccount}>
              Switch
            </Button>
          </span>
        )
      }
    >
      {body()}
    </AuthLayout>
  )
}
