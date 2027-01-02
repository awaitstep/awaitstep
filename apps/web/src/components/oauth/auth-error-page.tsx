import type { ReactNode } from 'react'
import { Clock, TriangleAlert, Unplug, X } from 'lucide-react'
import { cleanErrorCode } from '../auth/sign-in-problem'
import { AuthLayout } from '../shell/auth-layout'
import { AuthCard } from '../ui/auth-card'
import { buttonVariants } from '../ui/button'
import { CopyIconButton } from '../ui/copy-icon-button'
import { ShellLink } from '../ui/shell-link'
import { OutcomeTile } from './consent-outcome'

/** What a sign-in failed over, as far as its code says. */
type AuthErrorKind = 'denied' | 'app' | 'unfinished' | 'other'

const KIND_OF_CODE = new Map<string, AuthErrorKind>([
  ['access_denied', 'denied'],
  ['invalid_client', 'app'],
  ['client_disabled', 'app'],
  ['unauthorized_client', 'app'],
  ['invalid_request', 'app'],
  ['invalid_redirect', 'app'],
  ['unsupported_response_type', 'app'],
  ['unsupported_prompt_select_account', 'app'],
  ['state_mismatch', 'unfinished'],
  ['state_not_found', 'unfinished'],
  ['state_invalid', 'unfinished'],
  ['state_security_mismatch', 'unfinished'],
  ['no_code', 'unfinished'],
  ['invalid_code', 'unfinished'],
])

interface AuthErrorCopy {
  icon: ReactNode
  title: string
  lead: string
  /** The code helps whoever looks into it. */
  showsCode: boolean
  /** Signing in is what to do next, so its button stands out. */
  primary: boolean
}

const COPY: Record<AuthErrorKind, AuthErrorCopy> = {
  denied: {
    icon: <X />,
    title: 'You didn’t give access',
    lead: 'Nothing was shared. You can close this page.',
    showsCode: false,
    primary: false,
  },
  app: {
    icon: <Unplug />,
    title: 'This app couldn’t connect',
    lead: 'Nothing was shared. Go back to the app and connect again.',
    showsCode: true,
    primary: false,
  },
  unfinished: {
    icon: <Clock />,
    title: 'That sign-in didn’t finish',
    lead: 'It may have taken too long, or moved to another browser.',
    showsCode: false,
    primary: true,
  },
  other: {
    icon: <TriangleAlert />,
    title: 'Couldn’t finish signing in',
    lead: 'Try again. If it keeps happening, send this code to whoever runs this AwaitStep instance.',
    showsCode: true,
    primary: true,
  },
}

function nextStep(kind: AuthErrorKind, signedIn: boolean): { label: string; href: string } {
  if (kind === 'unfinished') return { label: 'Sign in again', href: '/sign-in' }
  return signedIn
    ? { label: 'Go to dashboard', href: '/dashboard' }
    : { label: 'Go to sign-in', href: '/sign-in' }
}

interface AuthErrorPageProps {
  /** The link's `error` as it came, of any type: anyone can write a link to this page. */
  error: unknown
  signedIn: boolean
}

/** Why a sign-in stopped, for one that has nowhere of its own to say it. */
export function AuthErrorPage({ error, signedIn }: AuthErrorPageProps) {
  const code = cleanErrorCode(error) ?? 'UNKNOWN'
  const kind = KIND_OF_CODE.get(code) ?? 'other'
  const { icon, title, lead, showsCode, primary } = COPY[kind]
  const next = nextStep(kind, signedIn)
  return (
    <AuthLayout>
      <AuthCard
        width="md"
        avatar={<OutcomeTile>{icon}</OutcomeTile>}
        title={title}
        lead={lead}
        actions={
          <ShellLink
            href={next.href}
            className={buttonVariants({
              variant: primary ? 'default' : 'outline',
              size: 'lg',
              // In line with the words, where no code stands between them.
              className: showsCode ? undefined : 'ml-15.5',
            })}
          >
            {next.label}
          </ShellLink>
        }
      >
        {showsCode && (
          <div className="flex min-h-11 items-center gap-2.5 rounded-md border border-border bg-card pl-3.5 pr-1.5 text-sm">
            <span className="shrink-0 text-muted-foreground">Error code</span>
            <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
              {code}
            </code>
            <CopyIconButton value={code} label="error code" className="size-8" />
          </div>
        )}
      </AuthCard>
    </AuthLayout>
  )
}
