import { createFileRoute, redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getCookie, getRequestHeader, deleteCookie } from '@tanstack/react-start/server'
import { apiFetch } from '../lib/cf-context'
import { readInstance } from '../extensions/instance-features'
import { safeRedirectPath } from '../lib/auth-redirect'
import { SignInPage, type AuthMethods } from '../components/auth/sign-in-page'
import { cleanErrorCode } from '../components/auth/sign-in-problem'

interface SignInContext {
  authenticated: boolean
  redirectPath: string | null
  authMethods: AuthMethods
  /** The instance takes new accounts by invite only (self-hosted Instance settings). */
  inviteOnly: boolean
}

const getSignInContext = createServerFn({ method: 'GET' }).handler(
  async (): Promise<SignInContext> => {
    // The cookie is readable and writable by script: only an app path is followed.
    const redirectPath = safeRedirectPath(getCookie('auth_redirect')) ?? null

    const authMethods = {
      github: process.env['GITHUB_ENABLED'] === 'true' || !!process.env['GITHUB_CLIENT_ID'],
      google: process.env['GOOGLE_ENABLED'] === 'true' || !!process.env['GOOGLE_CLIENT_ID'],
      magicLink: process.env['MAGIC_LINK_ENABLED'] === 'true' || !!process.env['RESEND_API_KEY'],
    }

    const cookie = getRequestHeader('cookie')
    const signedOut = async (): Promise<SignInContext> => ({
      authenticated: false,
      redirectPath,
      authMethods,
      inviteOnly: (await readInstance(apiFetch)).rules?.signups === 'invited',
    })
    if (!cookie) return signedOut()

    const res = await apiFetch('/api/auth/get-session', {
      headers: { cookie },
    })

    if (!res.ok) return signedOut()

    const data = await res.json()
    if (!data?.session) return signedOut()

    // Authenticated — clean up the cookie before redirecting
    if (redirectPath) {
      deleteCookie('auth_redirect', { path: '/' })
    }
    return { authenticated: true, redirectPath, authMethods, inviteOnly: false }
  },
)

export const Route = createFileRoute('/sign-in')({
  head: () => ({ meta: [{ title: 'Sign In | AwaitStep' }] }),
  // ?redirect= (an app path, e.g. back to an invite after switching account) wins over the cookie.
  // ?error= is where a failed GitHub, Google or email-link sign-in comes back.
  validateSearch: (search: Record<string, unknown>): { redirect?: string; error?: string } => ({
    redirect: safeRedirectPath(search['redirect']),
    ...(cleanErrorCode(search['error']) !== undefined && {
      error: cleanErrorCode(search['error']),
    }),
  }),
  beforeLoad: async ({ search }) => {
    const context = await getSignInContext()
    const redirectPath = search.redirect ?? context.redirectPath
    if (context.authenticated) {
      throw redirect({ href: redirectPath || '/dashboard' })
    }
    return {
      redirectPath,
      authMethods: context.authMethods,
      inviteOnly: context.inviteOnly,
    }
  },
  component: SignInRoute,
})

function SignInRoute() {
  const { redirectPath, authMethods, inviteOnly } = Route.useRouteContext()
  const { error } = Route.useSearch()
  return (
    <SignInPage
      redirectPath={redirectPath}
      authMethods={authMethods}
      errorCode={error}
      inviteOnly={inviteOnly}
    />
  )
}
