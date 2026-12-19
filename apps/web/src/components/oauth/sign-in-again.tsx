import { useState } from 'react'
import { LogIn } from 'lucide-react'
import { AuthCard } from '../ui/auth-card'
import { Button } from '../ui/button'
import { handleSignOut } from '../../lib/auth-client'

/** The app asked for a sign-in made just now: sign out, sign in, and the authorization goes on. */
export function SignInAgainView() {
  const [busy, setBusy] = useState(false)
  async function handleClick() {
    setBusy(true)
    await handleSignOut(window.location.pathname + window.location.search)
    setBusy(false)
  }
  return (
    <AuthCard
      width="md"
      avatar={
        <span
          aria-hidden="true"
          className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-border bg-muted text-foreground [&_svg]:size-5.5"
        >
          <LogIn />
        </span>
      }
      title="Sign in again to continue"
      lead="The app asked you to confirm it’s you."
    >
      <Button size="lg" onClick={handleClick} disabled={busy}>
        Sign in again
      </Button>
    </AuthCard>
  )
}
