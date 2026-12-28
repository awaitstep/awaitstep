import { useId, useState, type ChangeEvent, type SubmitEvent } from 'react'
import { Check } from 'lucide-react'
import { stripUnsafeText } from '@awaitstep/ir'
import { useUpdateProfile } from '../../data/dashboard/account'
import { errorFieldOf } from '../../data/dashboard/errors'
import type { Account } from '../../types/dashboard/account'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { SettingsCard } from '../ui/form-card'
import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'
import { SectionHeader } from '../ui/section-header'
import { TopBarContent } from '../navigation/top-bar-slot'
import { PhotoPicker } from './photo-picker'
import { failureText, failureLine } from '../../lib/action-toast'

const FORM_ID = 'account-profile'

/** About you (`AccountProfile`): photo, name (saved from the top bar), and email. */
export function AboutYouSection({ account }: { account: Account }) {
  const person = account.person
  const saveName = useUpdateProfile()
  const [name, setName] = useState(person.name)
  // As the server keeps it (no controls or direction overrides), so a saved name reads Saved.
  const trimmed = stripUnsafeText(name).trim()
  const changed = trimmed !== person.name
  const canSave = changed && trimmed !== ''

  function handleName(event: ChangeEvent<HTMLInputElement>) {
    saveName.reset()
    setName(event.target.value)
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (canSave) saveName.mutate({ name: trimmed })
  }

  // Only a problem with the name goes under it; a failed save (service down) goes below.
  const nameError =
    trimmed === ''
      ? 'Your name can’t be empty'
      : errorFieldOf(saveName.error) === 'name'
        ? failureText(saveName.error, 'Couldn’t save your profile.')
        : undefined
  const saveError =
    saveName.error && !nameError
      ? failureLine(saveName.error, 'Couldn’t save your profile.')
      : undefined

  return (
    <section className="settings-width flex flex-col gap-3">
      <TopBarContent>
        <Button
          type="submit"
          form={FORM_ID}
          size="sm"
          variant={changed ? 'default' : 'outline'}
          loading={saveName.isPending}
          disabled={!canSave}
        >
          {changed ? 'Save changes' : 'Saved'}
        </Button>
      </TopBarContent>
      <SectionHeader title="About you" />
      <SettingsCard>
        <PhotoPicker
          person={person}
          uploadLabel="Upload photo"
          hint="PNG, JPG, WebP or GIF up to 2 MB, at least 128 × 128 px. Shown when your GitHub or Google photo isn’t used."
        />
        <form id={FORM_ID} onSubmit={handleSubmit}>
          <FormField label="Full name" error={nameError}>
            <Input value={name} onChange={handleName} autoComplete="name" />
          </FormField>
        </form>
        {saveError && (
          <p role="alert" className="text-2xs text-status-error">
            {saveError}
          </p>
        )}
        <EmailField account={account} />
      </SettingsCard>
    </section>
  )
}

/** The address is the account (B10): it signs in with an email link and receives invites, and never changes. */
function EmailField({ account }: { account: Account }) {
  const email = account.person.email
  const inputId = useId()
  const statusId = useId()
  const hintId = useId()

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={inputId} className="text-sm font-medium text-foreground">
        Email
      </label>
      <div className="relative flex min-w-[220px]">
        <Input
          id={inputId}
          value={email}
          readOnly
          aria-describedby={account.emailVerified ? `${statusId} ${hintId}` : hintId}
          className="pr-24 text-muted-foreground"
        />
        {account.emailVerified && (
          <Badge
            id={statusId}
            variant="success"
            className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
          >
            <Check className="size-3" aria-hidden="true" />
            Verified
          </Badge>
        )}
      </div>
      <span id={hintId} className="text-2xs text-muted-foreground">
        Used to sign in with an email link and to receive invites. Google and GitHub connect to this
        address only.
      </span>
    </div>
  )
}
