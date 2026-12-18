import { useCallback, useState, type ChangeEvent, type FormEvent } from 'react'
import { Button } from '../ui/button'
import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'
import { clock, looksLikeEmail } from './sign-in-problem'

export const EMAIL_INVALID = 'Enter a valid email address, like you@company.com.'

interface MagicLinkFormProps {
  /** A link is being requested. */
  sending: boolean
  /** Seconds until another link may be asked for; 0 when it may be now. */
  lockedFor: number
  /** The page's challenge has no answer yet: the button waits for it. */
  waiting?: boolean
  onSend: (email: string) => void
}

/**
 * The work email and its button. The field itself is left to the browser
 * (uncontrolled) and its value copied into state, so what was typed or
 * autofilled before the page finished loading still counts; the button
 * waits for an address. The reason shows once the field has been left.
 */
export function MagicLinkForm({ sending, lockedFor, waiting, onSend }: MagicLinkFormProps) {
  const [email, setEmail] = useState('')
  const [touched, setTouched] = useState(false)
  const locked = lockedFor > 0
  const valid = looksLikeEmail(email)
  const error = touched && !valid ? EMAIL_INVALID : undefined

  // Reads what the browser already holds when React takes over the field.
  const readTyped = useCallback((field: HTMLInputElement | null) => {
    if (field?.value) setEmail(field.value)
  }, [])

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    setEmail(event.target.value)
  }

  function handleBlur() {
    setTouched(true)
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTouched(true)
    if (valid && !locked && !waiting) onSend(email.trim())
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5">
      <FormField label="Work email" error={error}>
        <Input
          ref={readTyped}
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          required
          onChange={handleChange}
          onBlur={handleBlur}
        />
      </FormField>
      <Button type="submit" disabled={sending || locked || waiting || !valid} className="w-full">
        {locked
          ? `Try again in ${clock(lockedFor)}`
          : sending
            ? 'Sending…'
            : 'Email me a sign-in link'}
      </Button>
      <p className="text-2xs text-center text-muted-foreground">
        New here? Signing in creates your account.
      </p>
    </form>
  )
}
