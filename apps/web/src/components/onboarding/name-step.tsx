import { useState, type ChangeEvent, type SubmitEvent } from 'react'
import { ArrowRight } from 'lucide-react'
import { stripUnsafeText } from '@awaitstep/ir'
import { errorFieldOf } from '../../data/dashboard/errors'
import { failureLine, failureText } from '../../lib/action-toast'
import { AuthCard } from '../ui/auth-card'
import { Button } from '../ui/button'
import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'
import { SignedInAs } from './signed-in-as'

const FAILED = 'Couldn’t continue. Try again.'

interface NameStepProps {
  email: string
  /** The one organization just joined. */
  joined: string | undefined
  /** Going on opens it, not another page they had asked for. */
  opensJoined: boolean
  busy: boolean
  error: Error | null
  onSubmit: (name: string) => void
  onEdit: () => void
}

/** "What should we call you?": for someone who starts in an organization that isn't theirs, or in none. */
export function NameStep({
  email,
  joined,
  opensJoined,
  busy,
  error,
  onSubmit,
  onEdit,
}: NameStepProps) {
  const [name, setName] = useState('')
  const trimmed = stripUnsafeText(name).trim()
  const nameError = errorFieldOf(error) === 'name' ? failureText(error, FAILED) : undefined

  function handleName(event: ChangeEvent<HTMLInputElement>) {
    onEdit()
    setName(event.target.value)
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (busy || trimmed === '') return
    onSubmit(trimmed)
  }

  return (
    <AuthCard
      width="sm"
      title={joined ? `You joined ${joined}` : 'Welcome to AwaitStep'}
      lead="What should we call you?"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <FormField label="Full name" hint="Shown to your teammates." error={nameError}>
          <Input value={name} onChange={handleName} autoComplete="name" autoFocus />
        </FormField>
        {error && !nameError && (
          <p role="alert" className="text-2xs text-status-error">
            {failureLine(error, FAILED)}
          </p>
        )}
        <Button type="submit" className="w-full" loading={busy} disabled={trimmed === ''}>
          <span className="truncate">{joined && opensJoined ? `Open ${joined}` : 'Continue'}</span>
          <ArrowRight aria-hidden="true" />
        </Button>
      </form>
      <SignedInAs email={email} />
    </AuthCard>
  )
}
