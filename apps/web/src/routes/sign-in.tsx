import { createFileRoute, redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getCookie, getRequestHeader, deleteCookie } from '@tanstack/react-start/server'
import { apiFetch } from '../lib/cf-context'
import installed from 'virtual:awaitstep/extensions'
import { readSignInInstance } from '../extensions/instance-features'
import { inviteOnly, signInChallengeId, signInChallengeOf } from '../extensions/account-pages'
import { enabledExtensions } from '../extensions/registry'
import { safeRedirectPath } from '../lib/auth-redirect'
import { SignInPage, type AuthMethods } from '../components/auth/sign-in-page'
import { cleanErrorCode } from '../components/auth/sign-in-problem'

// Signed in, the page redirects before anything is shown.
const NONE: AuthMethods = { github: false, google: false, magicLink: false }

interface SignInContext {
  authenticated: boolean
  redirectPath: string | null
  authMethods: AuthMethods
  /** An extension says new accounts come by invitation only. */
  inviteOnly: boolean
  /** The id of the enabled extension whose challenge the page draws, or null. */
  challengeId: string | null
}

/** What the signed-out page offers: the API's ways in, and whether an invitation comes first. */
async function readSignedOut(): Promise<
  Pick<SignInContext, 'authMethods' | 'inviteOnly' | 'challengeId'>
> {
  const instance = await readSignInInstance(apiFetch)
  const { github, google, emailLink } = instance.signInMethods
  const enabled = enabledExtensions(installed, instance.features)
  return {
    authMethods: { github, google, magicLink: emailLink },
    inviteOnly: inviteOnly(enabled, instance.ext),
    challengeId: signInChallengeId(enabled),
  }
}

const getSignInContext = createServerFn({ method: 'GET' }).handler(
  async (): Promise<SignInContext> => {
    // The cookie is readable and writable by script: only an app path is followed.
    const redirectPath = safeRedirectPath(getCookie('auth_redirect')) ?? null

    const cookie = getRequestHeader('cookie')
    const signedOut = async (): Promise<SignInContext> => ({
      authenticated: false,
      redirectPath,
      ...(await readSignedOut()),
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
    return {
      authenticated: true,
      redirectPath,
      authMethods: NONE,
      inviteOnly: false,
      challengeId: null,
    }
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
      challengeId: context.challengeId,
    }
  },
  component: SignInRoute,
})

function SignInRoute() {
  const { redirectPath, authMethods, inviteOnly, challengeId } = Route.useRouteContext()
  const { error } = Route.useSearch()
  return (
    <SignInPage
      redirectPath={redirectPath}
      authMethods={authMethods}
      errorCode={error}
      inviteOnly={inviteOnly}
      challenge={signInChallengeOf(installed, challengeId)}
    />
  )
}
