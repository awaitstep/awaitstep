import { createFileRoute } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeader } from '@tanstack/react-start/server'
import { apiFetch } from '../lib/cf-context'
import { cleanErrorCode } from '../components/auth/sign-in-problem'
import { AuthErrorPage } from '../components/oauth/auth-error-page'

/** Signed out too when the API can't say: the page is about an error already, and shows either way. */
const isSignedIn = createServerFn({ method: 'GET' }).handler(async (): Promise<boolean> => {
  const cookie = getRequestHeader('cookie')
  if (!cookie) return false
  try {
    const res = await apiFetch('/api/auth/get-session', { headers: { cookie } })
    if (!res.ok) return false
    const data = (await res.json()) as { session?: unknown } | null
    return Boolean(data?.session)
  } catch {
    return false
  }
})

// Where the sign-in server sends a failure that has nowhere else to go. The
// description that comes with the code is left out: anyone can write that link.
export const Route = createFileRoute('/oauth/error')({
  head: () => ({ meta: [{ title: 'Sign-in error | AwaitStep' }] }),
  validateSearch: (search: Record<string, unknown>): { error?: string } => {
    const error = cleanErrorCode(search['error'])
    return error === undefined ? {} : { error }
  },
  beforeLoad: async () => ({ signedIn: await isSignedIn() }),
  component: AuthErrorRoute,
})

function AuthErrorRoute() {
  const { error = 'UNKNOWN' } = Route.useSearch()
  const { signedIn } = Route.useRouteContext()
  return <AuthErrorPage code={error} signedIn={signedIn} />
}
