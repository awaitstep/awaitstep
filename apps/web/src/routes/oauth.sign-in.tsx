import { createFileRoute, redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeader } from '@tanstack/react-start/server'
import { apiFetch } from '../lib/cf-context'
import { signInPath } from '../lib/auth-redirect'
import { resumeAuthorization } from '../components/oauth/resume-authorization'
import { SignInAgainView } from '../components/oauth/sign-in-again'

/** When the current session began, in ms; null when signed out. */
const sessionStartedAt = createServerFn({ method: 'GET' }).handler(
  async (): Promise<number | null> => {
    const cookie = getRequestHeader('cookie')
    if (!cookie) return null
    const res = await apiFetch('/api/auth/get-session', { headers: { cookie } })
    if (!res.ok) return null
    const data = (await res.json().catch(() => null)) as {
      session?: { createdAt?: string }
    } | null
    if (!data?.session) return null
    const at = Date.parse(data.session.createdAt ?? '')
    return Number.isFinite(at) ? at : 0
  },
)

/**
 * Where an agent app's authorization sends someone who must sign in. Signed
 * out, they sign in and come back here; signed in, the authorization starts
 * again with their session.
 */
export const Route = createFileRoute('/oauth/sign-in')({
  beforeLoad: async ({ location }) => {
    const next = resumeAuthorization(location.searchStr, await sessionStartedAt())
    if (next.kind === 'sign-in') throw redirect({ href: signInPath(location.href) })
    if (next.kind === 'authorize') {
      throw redirect({ href: `/api/auth/oauth2/authorize?${next.query}`, reloadDocument: true })
    }
  },
  component: SignInAgainView,
})
