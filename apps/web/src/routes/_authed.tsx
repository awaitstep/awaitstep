import { createFileRoute, Navigate, Outlet, redirect, useMatches } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeader, setCookie } from '@tanstack/react-start/server'
import { welcomeGate } from '../components/onboarding/onboarding-steps'
import { ConfirmItsYou } from '../components/second-step/confirm-its-you'
import { askedPath } from '../lib/asked-path'
import { safeRedirectPath } from '../lib/auth-redirect'
import { apiFetch } from '../lib/cf-context'
import { sendsToDashboard } from '../lib/shell-routes'
import { useAuthStore } from '../stores/auth-store'
import { useInstanceStore } from '../stores/instance-store'
import { loadAuthData, welcomeNeeds, type AuthData } from '../lib/auth-data'
import { useOrgStore } from '../stores/org-store'
import OrgWrapper from '../wrappers/org'

const getAuthData = createServerFn({ method: 'GET' }).handler(
  async (): Promise<AuthData | null> => {
    const cookie = getRequestHeader('cookie')
    if (!cookie) return null
    return loadAuthData(apiFetch, cookie)
  },
)

const saveRedirectPath = createServerFn({ method: 'POST' })
  // Only an app path is ever saved, whoever calls this.
  .validator((data: string) => safeRedirectPath(data) ?? '/dashboard')
  .handler(async ({ data: path }) => {
    setCookie('auth_redirect', path, {
      path: '/',
      httpOnly: false,
      maxAge: 60 * 5,
      sameSite: 'lax',
    })
  })

export const Route = createFileRoute('/_authed')({
  loader: async ({ location }) => {
    // Read before anything is awaited, while the request is this page's.
    const asked = { pathname: location.pathname, href: askedPath(location) }
    const data = await getAuthData()
    if (!data) {
      await saveRedirectPath({ data: asked.href })
      throw redirect({ to: '/sign-in' })
    }
    // A new account goes through the first-run screens before anything else.
    const welcome = welcomeGate(data.sessionData.user, asked, welcomeNeeds(data))
    if (welcome) throw redirect({ to: '/welcome', search: welcome, replace: true })
    return data
  },
  staleTime: 5 * 60 * 1000,
  component: AuthedLayout,
})

function AuthedLayout() {
  const loaderData = Route.useLoaderData()
  const matches = useMatches()
  // An org created on /dashboard joins the store; the loader's list is up to 5 minutes old.
  const addedOrgs = useOrgStore((s) => s.organizations.length)

  useAuthStore.getState().setSession(loaderData.sessionData)
  useInstanceStore.getState().setInstance(loaderData)

  // The old pages need an organization: with none, /dashboard offers to make one (D-DB-7).
  if (sendsToDashboard(loaderData.organizations.length, addedOrgs, matches)) {
    return <Navigate to="/dashboard" replace />
  }

  return (
    <>
      <OrgWrapper organizations={loaderData.organizations} />
      <Outlet />
      <ConfirmItsYou />
    </>
  )
}
