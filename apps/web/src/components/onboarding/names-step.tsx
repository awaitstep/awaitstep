import { useState, type ChangeEvent, type SubmitEvent } from 'react'
import { ArrowRight } from 'lucide-react'
import { stripUnsafeText } from '@awaitstep/ir'
import { errorFieldOf } from '../../data/dashboard/errors'
import { useStartOrganization } from '../../data/dashboard/onboarding'
import { failureLine, failureText } from '../../lib/action-toast'
import { AuthCard } from '../ui/auth-card'
import { Button } from '../ui/button'
import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'
import { suggestedOrganizationName, type WelcomeNeeds } from './onboarding-steps'
import { SignedInAs } from './signed-in-as'

const FAILED = 'Couldn’t continue. Try again.'

interface NamesStepProps {
  user: { name?: string | null; email: string }
  /** Where the person was heading before the screens took over. */
  next: string | undefined
  needs: WelcomeNeeds
}

/** "Welcome to AwaitStep": the person's name and their organization's, which a project is waiting in after. */
export function NamesStep({ user, next, needs }: NamesStepProps) {
  const start = useStartOrganization(next, needs)
  const [name, setName] = useState(user.name?.trim() ?? '')
  // Follows the name until the person types their own.
  const [typed, setTyped] = useState<string | null>(null)
  const organizationName = typed ?? suggestedOrganizationName(name)
  const busy = start.isPending || start.isSuccess
  // As the server keeps them: no controls or direction overrides.
  const names = {
    name: stripUnsafeText(name).trim(),
    organizationName: stripUnsafeText(organizationName).trim(),
  }
  const field = errorFieldOf(start.error)
  const errorFor = (which: string) =>
    field === which ? failureText(start.error, FAILED) : undefined

  function handleName(event: ChangeEvent<HTMLInputElement>) {
    if (start.isError) start.reset()
    setName(event.target.value)
  }

  function handleOrganizationName(event: ChangeEvent<HTMLInputElement>) {
    if (start.isError) start.reset()
    setTyped(event.target.value)
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (busy || names.name === '' || names.organizationName === '') return
    start.mutate(names)
  }

  return (
    <AuthCard width="sm" title="Welcome to AwaitStep" lead="You can change both later.">
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <FormField label="Full name" hint="Shown to your teammates." error={errorFor('name')}>
          <Input value={name} onChange={handleName} autoComplete="name" autoFocus />
        </FormField>
        <FormField label="Organization name" error={errorFor('organizationName')}>
          <Input
            value={organizationName}
            onChange={handleOrganizationName}
            autoComplete="organization"
          />
        </FormField>
        {start.error && !field && (
          <p role="alert" className="text-2xs text-status-error">
            {failureLine(start.error, FAILED)}
          </p>
        )}
        <Button
          type="submit"
          className="w-full"
          loading={busy}
          disabled={names.name === '' || names.organizationName === ''}
        >
          Continue
          <ArrowRight aria-hidden="true" />
        </Button>
      </form>
      <SignedInAs email={user.email} />
    </AuthCard>
  )
}
