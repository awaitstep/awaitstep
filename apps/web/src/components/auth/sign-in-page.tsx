import installed from 'virtual:awaitstep/extensions'
import { extensionRefusals } from '../../extensions/account-pages'
import { useState, type ComponentType } from 'react'
import { SIGN_IN_CHALLENGE_HEADER } from '@awaitstep/ir'
import type { SignInChallengeProps } from '../../extensions/types'
import { KeyRound, Mail } from 'lucide-react'
import { actionToast, failureLine } from '../../lib/action-toast'
import { ApiError } from '../../lib/api-client'
import { authClient } from '../../lib/auth-client'
import { isInvitePath, signInPath } from '../../lib/auth-redirect'
import { getOrigin } from '../../lib/utils'
import { GitHubIcon, GoogleIcon } from '../icons/provider-icons'
import { AuthCard } from '../ui/auth-card'
import { Button } from '../ui/button'
import { Separator } from '../ui/separator'
import { Tile } from '../ui/tile'
import { AuthLayout } from '../shell/auth-layout'
import { MagicLinkForm } from './magic-link-form'
import { SignInAlert } from './sign-in-alert'
import { passkeyProblem } from '../second-step/second-step-format'
import { problemCopy, problemFromCode, type SignInProblem } from './sign-in-problem'
import { useCountdown } from './use-countdown'

const FOOTER_LINKS = [{ label: 'Docs', href: 'https://docs.awaitstep.dev' }]

export interface AuthMethods {
  github: boolean
  google: boolean
  magicLink: boolean
}

interface SignInPageProps {
  /** Where to go after signing in; the old dashboard when none was saved (D-P9-1). */
  redirectPath: string | null
  /** The sign-in methods this instance turns on. */
  authMethods: AuthMethods
  /** Back from a provider or an email link that failed: the `?error=` code. */
  errorCode?: string
  /** The instance takes new accounts by invite only. */
  inviteOnly?: boolean
  /** An extension's challenge: the email link and the providers wait for its answer. */
  challenge?: ComponentType<SignInChallengeProps>
}

const SIGN_IN_FAILED = 'Couldn’t sign you in. Try again.'

/** better-auth's limiter names the wait in `X-Retry-After`; its magic-link window is a minute. */
const DEFAULT_RETRY_SECONDS = 60

interface AuthRefusal {
  message?: string
  status?: number
}

/**
 * `SignIn`: GitHub, Google and an email link. Real auth, the one W1 page not
 * on sample data; only its look changed.
 */
// The words for every installed extension's refusal codes.
const SIGN_IN_REFUSALS = extensionRefusals(installed)

export function SignInPage({
  redirectPath,
  authMethods,
  errorCode,
  inviteOnly,
  challenge: Challenge,
}: SignInPageProps) {
  const hasOAuth = authMethods.github || authMethods.google
  const forInvite = isInvitePath(redirectPath)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [passkeyBusy, setPasskeyBusy] = useState(false)
  const [problem, setProblem] = useState<SignInProblem | null>(() =>
    problemFromCode(errorCode, SIGN_IN_REFUSALS),
  )
  // The challenge's answer, and which mount of it is on the page: an answer
  // works once, so every attempt spends it and draws the challenge anew.
  const [answer, setAnswer] = useState<{ token: string | null; round: number }>({
    token: null,
    round: 0,
  })
  const waiting = Boolean(Challenge) && answer.token === null
  const lock = useCountdown()
  // The limit lifts by itself: when the clock runs out the alert goes too.
  const locked = problem?.kind === 'rate' && lock.remaining > 0
  const shown = problem?.kind === 'rate' && !locked ? null : problem

  const appURL = getOrigin()
  const callbackURL = redirectPath ? `${appURL}${redirectPath}` : `${appURL}/dashboard`
  // A failed link or provider comes back here, still knowing where the person was headed.
  const errorCallbackURL = `${appURL}${signInPath(redirectPath ?? undefined)}`

  // better-auth's refusal (with its status), or nothing for a lost connection.
  function fail(refusal?: AuthRefusal | null, retryAfter?: number) {
    const error = refusal ? new ApiError(refusal.message ?? '', refusal.status ?? 400) : null
    if (refusal?.status === 429) {
      lock.start(retryAfter && retryAfter > 0 ? retryAfter : DEFAULT_RETRY_SECONDS)
      setProblem({ kind: 'rate' })
    } else {
      setProblem({ kind: 'failed', detail: failureLine(error, SIGN_IN_FAILED) })
    }
    actionToast.error(failureLine(error, 'Couldn’t sign you in'))
  }

  /** The header a challenged sign-in carries, spending the answer it holds; nothing without a challenge. */
  function spendAnswer(): { headers: Record<string, string> } | undefined {
    if (!Challenge || answer.token === null) return undefined
    const headers = { [SIGN_IN_CHALLENGE_HEADER]: answer.token }
    setAnswer(({ round }) => ({ token: null, round: round + 1 }))
    return { headers }
  }

  function challengedFetch(): { fetchOptions?: { headers: Record<string, string> } } {
    const spent = spendAnswer()
    return spent ? { fetchOptions: spent } : {}
  }

  function checkError(res: { error?: AuthRefusal | null }) {
    if (res.error) fail(res.error)
  }

  function handleMagicLink(email: string) {
    setLoading(true)
    setProblem(null)
    let retryAfter: number | undefined
    authClient.signIn
      .magicLink({
        email,
        callbackURL,
        errorCallbackURL,
        fetchOptions: {
          ...spendAnswer(),
          onError: (ctx) => {
            retryAfter = Number(ctx.response.headers.get('x-retry-after')) || undefined
          },
        },
      })
      .then((res) => {
        if (res.error) return fail(res.error, retryAfter)
        setSentTo(email)
        // The same answer for every address: it can't say whether mail went out.
        actionToast.success('Check your email')
      })
      .catch(() => fail())
      .finally(() => setLoading(false))
  }

  // On success the browser leaves for the provider: nothing to toast.
  function handleSocial(provider: 'github' | 'google') {
    setProblem(null)
    authClient.signIn
      .social({ provider, callbackURL, errorCallbackURL, ...challengedFetch() })
      .then(checkError)
      .catch(() => fail())
  }

  function handleGitHub() {
    handleSocial('github')
  }

  function handleGoogle() {
    handleSocial('google')
  }

  // A passkey signs in on its own. Closing the browser's prompt is not a failure.
  function handlePasskey() {
    setProblem(null)
    setPasskeyBusy(true)
    authClient.signIn
      .passkey()
      .then((res) => {
        if (!res.error) {
          window.location.assign(redirectPath ?? '/dashboard')
          return
        }
        const message = passkeyProblem(res.error, 'That passkey didn’t work.')
        if (message !== null) fail({ message, status: res.error.status })
      })
      .catch(() => fail())
      .finally(() => setPasskeyBusy(false))
  }

  function handleDifferentEmail() {
    setSentTo(null)
  }

  function handleAnswer(token: string | null) {
    setAnswer(({ round }) => ({ token, round }))
  }

  if (sentTo) {
    return (
      <AuthLayout footerLinks={FOOTER_LINKS} scene>
        <AuthCard
          width="sm"
          title="Check your email"
          lead={`If ${sentTo} can sign in here, a link is on its way.${forInvite ? ' Open it to accept your invite.' : ''}`}
          actions={
            <Button type="button" variant="outline" onClick={handleDifferentEmail}>
              Use a different email
            </Button>
          }
        >
          <div className="flex items-center gap-3 rounded border border-border bg-card px-4 py-3.5">
            <Tile tone="ok" size="sm">
              <Mail />
            </Tile>
            <span className="text-sm leading-relaxed text-muted-foreground">
              {/* Better Auth's magic link lasts 300 s; the board said 10 minutes. */}
              The link works once and expires in 5 minutes. Open it on this device.
            </span>
          </div>
        </AuthCard>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout footerLinks={FOOTER_LINKS} scene>
      <AuthCard
        width="sm"
        title={forInvite ? 'Sign in to accept your invite' : 'Sign in to AwaitStep'}
        lead={
          forInvite
            ? 'Use the email address the invite was sent to. You’ll come straight back to the invite.'
            : inviteOnly
              ? 'New accounts are by invite only.'
              : 'Build durable workflows with your team.'
        }
      >
        {shown && <SignInAlert {...problemCopy(shown, authMethods.magicLink)} />}
        {hasOAuth && (
          <div className="flex flex-col gap-2.5">
            {authMethods.github && (
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={handleGitHub}
                disabled={waiting}
              >
                <GitHubIcon className="size-4" />
                Continue with GitHub
              </Button>
            )}
            {authMethods.google && (
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={handleGoogle}
                disabled={waiting}
              >
                <GoogleIcon className="size-4" />
                Continue with Google
              </Button>
            )}
          </div>
        )}
        {hasOAuth && authMethods.magicLink && (
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <Separator className="flex-1" />
            or
            <Separator className="flex-1" />
          </div>
        )}
        {authMethods.magicLink && (
          <MagicLinkForm
            sending={loading}
            lockedFor={locked ? lock.remaining : 0}
            waiting={waiting}
            onSend={handleMagicLink}
          />
        )}
        <Button
          type="button"
          variant="ghost"
          className="w-full"
          onClick={handlePasskey}
          loading={passkeyBusy}
        >
          <KeyRound aria-hidden="true" />
          Sign in with a passkey
        </Button>
        {Challenge && (hasOAuth || authMethods.magicLink) && (
          <Challenge key={answer.round} onToken={handleAnswer} />
        )}
        {!hasOAuth && !authMethods.magicLink && (
          <p className="text-sm text-muted-foreground">
            No other way to sign in is set up. You can add one in the instance’s environment
            variables.
          </p>
        )}
      </AuthCard>
    </AuthLayout>
  )
}
