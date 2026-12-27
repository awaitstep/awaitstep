import { handleSignOut } from '../../lib/auth-client'
import { Button } from '../ui/button'

/** Whose first run this is, and the way out for someone else. */
export function SignedInAs({ email }: { email: string }) {
  function handleSignOutClick() {
    void handleSignOut()
  }

  return (
    <p className="text-xs text-muted-foreground">
      Signed in as {email}.{' '}
      <Button
        type="button"
        variant="link"
        className="h-auto p-0 text-xs"
        onClick={handleSignOutClick}
      >
        Sign out
      </Button>
    </p>
  )
}
