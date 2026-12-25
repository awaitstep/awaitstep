import { useState, type ChangeEvent, type SubmitEvent } from 'react'
import { useIsMutating } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { stripUnsafeText } from '@awaitstep/ir'
import { PROFILE_SAVE_KEY } from '../../data/dashboard/account'
import { viewerFromUser } from '../../data/dashboard/api/session'
import { errorFieldOf } from '../../data/dashboard/errors'
import { useFinishYouStep } from '../../data/dashboard/onboarding'
import { handleSignOut } from '../../lib/auth-client'
import { failureText, failureLine } from '../../lib/action-toast'
import { PhotoPicker } from '../account-pages/photo-picker'
import { AuthCard } from '../ui/auth-card'
import { Button } from '../ui/button'
import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'

interface YouStepProps {
  user: { id: string; name?: string | null; email: string; image?: string | null }
  /** Where the person was heading before the screens took over. */
  next: string | undefined
}

/** "What should we call you?" (40a): a photo if they like, and the name others see. */
export function YouStep({ user, next }: YouStepProps) {
  const saved = user.name?.trim() ?? ''
  const finish = useFinishYouStep(next)
  // A photo still saving re-reads the session when it lands: Continue waits
  // for it, so that read can't put back the session from before Continue.
  const savingPhoto = useIsMutating({ mutationKey: PROFILE_SAVE_KEY }) > 0
  const [name, setName] = useState(saved)
  // As the server keeps it: no controls or direction overrides.
  const trimmed = stripUnsafeText(name).trim()
  const lead =
    saved === ''
      ? 'You signed in with a link, so we only have your email.'
      : 'This is the name your teammates see.'

  function handleName(event: ChangeEvent<HTMLInputElement>) {
    finish.reset()
    setName(event.target.value)
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (trimmed === '' || savingPhoto) return
    finish.mutate({ name: trimmed === saved ? undefined : trimmed })
  }

  function handleSignOutClick() {
    void handleSignOut()
  }

  // Only a problem with the name goes under it; a failed save (service down) goes below.
  const nameError =
    errorFieldOf(finish.error) === 'name'
      ? failureText(finish.error, 'Couldn’t continue. Try again.')
      : undefined
  const saveError =
    finish.error && !nameError
      ? failureLine(finish.error, 'Couldn’t continue. Try again.')
      : undefined

  return (
    <AuthCard width="sm" title="What should we call you?" lead={lead}>
      <PhotoPicker
        person={viewerFromUser(user, null)}
        uploadLabel="Add a photo"
        hint="Optional. Initials work fine."
      />
      <form onSubmit={handleSubmit} className="flex flex-col gap-5.5">
        <FormField label="Full name" error={nameError} hint="Shown on members lists and invites.">
          <Input value={name} onChange={handleName} autoComplete="name" autoFocus />
        </FormField>
        {saveError && (
          <p role="alert" className="text-2xs text-status-error">
            {saveError}
          </p>
        )}
        <Button
          type="submit"
          className="w-full"
          loading={finish.isPending}
          disabled={trimmed === '' || savingPhoto}
        >
          Continue
          <ArrowRight aria-hidden="true" />
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">
        Signed in as {user.email}.{' '}
        <Button
          type="button"
          variant="link"
          className="h-auto p-0 text-xs"
          onClick={handleSignOutClick}
        >
          Sign out
        </Button>
      </p>
    </AuthCard>
  )
}
