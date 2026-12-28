import { useState } from 'react'
import { useEnabledExtensions } from '../../extensions/registry'
import { setupNeededBy } from '../../extensions/sessions'
import { useAuthStore } from '../../stores/auth-store'
import { useInstanceStore } from '../../stores/instance-store'
import { AccountSteps } from './account-steps'
import { GoTo } from './go-to'
import { afterWelcome, startedProject, welcomeScreen, type WelcomeNeeds } from './onboarding-steps'
import { SecurityStep } from './security-step'
import { SteppyWelcome } from './steppy-welcome'

interface WelcomePageProps {
  /** Where the person was heading before the screens took over. */
  next: string | undefined
  /** The project they just started, as the address has it. */
  project: string | undefined
  /** The person is in an organization already. */
  inOrganization: boolean
  /** What the install still asks of them. */
  needs: WelcomeNeeds
}

/** /welcome: whichever first-run screen is still to do, then onward. */
export function WelcomePage({ next, project, inOrganization, needs }: WelcomePageProps) {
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
  const started = startedProject(project)
  const secondStep = needs.secondStep || securing
  const screen = welcomeScreen(user, { ...needs, secondStep }, started)
  if (screen === 'security') return <SecurityStep onDone={handleSecured} />
  if (screen === 'account') {
    return <AccountSteps user={user} inOrganization={inOrganization} next={next} needs={needs} />
  }
  if (screen === 'setup' && Setup) return <Setup next={next} />
  if (screen === 'steppy' && started) return <SteppyWelcome user={user} project={started} />
  return <GoTo href={afterWelcome(next)} />
}
