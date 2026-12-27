import { useState } from 'react'
import { useEnabledExtensions } from '../../extensions/registry'
import { setupNeededBy } from '../../extensions/sessions'
import { useAuthStore } from '../../stores/auth-store'
import { useInstanceStore } from '../../stores/instance-store'
import { AccountSteps } from './account-steps'
import { GoTo } from './go-to'
import { afterWelcome, welcomeScreen, type WelcomeNeeds } from './onboarding-steps'
import { SecurityStep } from './security-step'

interface WelcomePageProps {
  /** Where the person was heading before the screens took over. */
  next: string | undefined
  /** The person is in an organization already. */
  inOrganization: boolean
  /** What the install still asks of them. */
  needs: WelcomeNeeds
}

/** /welcome: whichever first-run screen is still to do, then onward. */
export function WelcomePage({ next, inOrganization, needs }: WelcomePageProps) {
  const user = useAuthStore((s) => s.user)
  const sessions = useInstanceStore((s) => s.sessions)
  const Setup = setupNeededBy(useEnabledExtensions(), sessions)?.slots?.['welcome.setup']
  // Once asked for a second step, Security stays through its own screens (the
  // recovery codes), though the account has one by then.
  const [securing, setSecuring] = useState(needs.secondStep === true)

  function handleSecured() {
    setSecuring(false)
  }

  if (!user) return null
  const screen = welcomeScreen(user, { ...needs, secondStep: needs.secondStep || securing })
  if (screen === 'security') return <SecurityStep onDone={handleSecured} />
  if (screen === 'account') {
    return <AccountSteps user={user} inOrganization={inOrganization} next={next} needs={needs} />
  }
  if (screen === 'setup' && Setup) return <Setup next={next} />
  return <GoTo href={afterWelcome(next)} />
}
