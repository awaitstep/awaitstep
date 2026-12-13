import { useState } from 'react'
import type { InstanceSettings } from '@awaitstep/ir/self-host'
import { ChipInput } from '../../components/ui/chip-input'
import { FieldGroup, FormField } from '../../components/ui/form-field'
import { SegmentedChoice } from '../../components/ui/segmented-choice'
import { ORG_CREATION_OPTIONS, SIGNUP_OPTIONS, commitDomains } from './instance-settings-form'

type AccessValues = Pick<InstanceSettings, 'signups' | 'allowedDomains' | 'orgCreation'>

interface FieldProps {
  values: AccessValues
  onChange: (change: Partial<AccessValues>) => void
}

/** New sign-ups: anyone, or invited people only. */
export function SignupsField({ values, onChange }: FieldProps) {
  function handleChange(signups: AccessValues['signups']) {
    onChange({ signups })
  }

  return (
    <FieldGroup size="md" legend="New sign-ups" hint="Invited people can always create an account.">
      <SegmentedChoice
        label="New sign-ups"
        options={[...SIGNUP_OPTIONS]}
        value={values.signups}
        onChange={handleChange}
      />
    </FieldGroup>
  )
}

const DOMAINS_HINT =
  'Only these addresses can sign in or sign up. Empty allows any. Owners can always sign in.'

/** Allowed email domains, as chips; what isn't a domain stays in the field to fix. */
interface DomainsFieldProps extends FieldProps {
  hint?: string
  /** Whether text is typed that isn't in the list yet. */
  onTyping?: (typing: boolean) => void
}

export function DomainsField({
  values,
  onChange,
  hint = DOMAINS_HINT,
  onTyping,
}: DomainsFieldProps) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)

  function handleDraft(text: string) {
    setDraft(text)
    onTyping?.(text.trim() !== '')
    setError(null)
  }

  function handleCommit(text: string) {
    const result = commitDomains(values.allowedDomains, text)
    setDraft(result.draft)
    onTyping?.(false)
    setError(result.error)
    if (result.domains.length !== values.allowedDomains.length) {
      onChange({ allowedDomains: result.domains })
    }
  }

  function handleRemove(domain: string) {
    onChange({ allowedDomains: values.allowedDomains.filter((item) => item !== domain) })
  }

  return (
    <FormField size="md" label="Allowed email domains" hint={hint} error={error}>
      <ChipInput
        values={values.allowedDomains}
        draft={draft}
        onDraftChange={handleDraft}
        onCommit={handleCommit}
        onRemove={handleRemove}
        placeholder={values.allowedDomains.length === 0 ? 'acme.com, acme.dev' : undefined}
      />
    </FormField>
  )
}

/** Who can create organizations: anyone, or instance owners only. */
export function OrgCreationField({ values, onChange }: FieldProps) {
  function handleChange(orgCreation: AccessValues['orgCreation']) {
    onChange({ orgCreation })
  }

  return (
    <FieldGroup
      size="md"
      legend="Who can create organizations"
      hint="Everyone else joins by invite."
    >
      <SegmentedChoice
        label="Who can create organizations"
        options={[...ORG_CREATION_OPTIONS]}
        value={values.orgCreation}
        onChange={handleChange}
      />
    </FieldGroup>
  )
}
